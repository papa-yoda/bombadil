"""Reconcile the managed sections of Markdown notes in a mounted vault."""

import hashlib
import json
import logging
import os
import re
import sqlite3
import tempfile
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from threading import Event, RLock
from typing import Literal

from pydantic import BaseModel, Field

from app.services.integrations import allowed_roots

Metadata = Literal["author", "title", "highlight_date", "year_published", "date_started", "date_finished"]
START = "<!-- bombadil:highlights:start -->"
END = "<!-- bombadil:highlights:end -->"
SECTION = re.compile(r"^" + re.escape(START) + r"\r?\n.*?^" + re.escape(END) + r"(?:\r?\n|$)", re.M | re.S)
MARKERS = re.compile(r"^(?:" + re.escape(START) + "|" + re.escape(END) + r")\r?$", re.M)
LOCK = RLock()
WAKE = Event()
MISSING = {
    "author": "Unknown author", "highlight_date": "Unknown highlight date",
    "year_published": "Unknown publication year", "date_started": "Unknown start date",
    "date_finished": "Unknown finish date", "title": "Untitled",
}
BOOK_METADATA_FIELDS = frozenset(MISSING) - {"highlight_date"}


class ExportSettings(BaseModel):
    enabled: bool = False
    automated: bool = True
    filename_template: str = Field(default="", max_length=4096)
    headings: list[Metadata] = Field(default_factory=list, max_length=5)


def stored_config(conn: sqlite3.Connection) -> dict:
    row = conn.execute("SELECT config FROM obsidian_settings WHERE id = 1").fetchone()
    return json.loads(row["config"]) if row else {}


def settings(conn: sqlite3.Connection) -> ExportSettings:
    return ExportSettings.model_validate(stored_config(conn))


def queue_after_commit(conn: sqlite3.Connection) -> None:
    try:
        config = settings(conn)
        if config.enabled and config.automated:
            WAKE.set()
    except (ValueError, sqlite3.Error):
        # The library change is already committed. The periodic worker will retry.
        logging.getLogger(__name__).exception("Could not queue the Markdown export")


def relative_parts(value: str, templates: bool = False) -> list[str]:
    if not value:
        return []
    parts = value.rstrip("/").split("/")
    for part in parts:
        literal = re.sub(r"\{([a-z_]+)\}", lambda m: "field" if m[1] in MISSING else m[0], part) if templates else part
        if literal.casefold() in ("", ".", "..", ".obsidian", ".git", ".trash") or re.search(r'[\x00-\x1f<>:"\\|?*{}]', literal):
            raise ValueError("Use valid path components and supported metadata fields.")
        if len(literal.encode()) > 180:
            raise ValueError("A folder name is too long.")
    return parts


def filename(value: str) -> str:
    value = unicodedata.normalize("NFC", value)
    value = re.sub(r'[\x00-\x1f<>:"/\\|?*{}]', "_", value).strip(" .") or "_"
    if value.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL", *(f"{p}{i}" for p in ("COM", "LPT") for i in range(1, 10))}:
        value = "_" + value
    if len(value.encode()) > 140:
        return value.encode()[:120].decode(errors="ignore") + "-" + key(value)[:12]
    return value


def key(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def markdown_line(value: str) -> str:
    value = " ".join(value.splitlines())
    return re.sub(r"([\\`*_\[\]<>#&])", r"\\\1", value)


def render(rows: list[dict], headings: list[Metadata], depth: int = 2) -> list[str]:
    if headings:
        groups = defaultdict(list)
        for row in rows:
            groups[row[headings[0]]].append(row)
        lines = []
        for label, entries in sorted(groups.items(), key=lambda group: (group[0].casefold(), group[0])):
            lines.extend([f"{'#' * depth} {markdown_line(label)}", ""])
            lines.extend(render(entries, headings[1:], depth + 1))
        return lines
    lines = []
    for row in rows:
        lines.extend("> " + line for line in row["quote"].splitlines())
        if row["note"]:
            lines.extend(["", *("> " + line for line in row["note"].splitlines())])
        if row["location"] or row["source_url"]:
            lines.extend(["", " · ".join(markdown_line(value) for value in (row["location"], row["source_url"]) if value)])
        lines.append("")
    return lines


def template_parts(template: str) -> tuple[Path, list[str]]:
    if not template.startswith("/") or not template.endswith(".md"):
        raise ValueError("Enter an absolute server path ending in .md.")
    parts = relative_parts(template[1:], templates=True)
    root = Path("/")
    while len(parts) > 1 and "{" not in parts[0]:
        root /= parts.pop(0)
    check_directory(root)
    return root, parts


def build_notes(conn: sqlite3.Connection, config: ExportSettings, parts: list[str]) -> dict[str, str]:
    if len(set(config.headings)) != len(config.headings):
        raise ValueError("Choose each heading field only once.")
    groups = defaultdict(list)
    for row in conn.execute("""
        SELECT b.id AS book, b.title, b.author, b.year_published, b.date_started, b.date_finished,
               h.quote, h.note, h.location, h.source_url,
               substr(CASE h.source WHEN 'manual' THEN h.created_at ELSE h.highlighted_at END, 1, 10) AS highlight_date
        FROM highlights h JOIN books b ON b.id = h.book_id
        ORDER BY COALESCE(h.highlighted_at, h.created_at), h.id
    """):
        entry = dict(row)
        for field, fallback in MISSING.items():
            entry[field] = str(entry[field] or "").strip() or fallback
        expanded = [re.sub(r"\{([a-z_]+)\}", lambda m: filename(entry[m[1]]), part) for part in parts]
        relative = "/".join(expanded)
        relative_parts(relative)
        identity = entry["book"] if "{title}" in config.filename_template else None
        groups[(relative.casefold(), identity)].append((relative, entry))

    candidates = defaultdict(list)
    for (folded, identity), group in groups.items():
        base = min(path for path, _ in group)[:-3]
        entries = [entry for _, entry in group]
        label = entries[0]["title"] if identity is not None else Path(base).name
        candidates[folded[:-3]].append((base, identity, label, entries))

    notes = {}
    reserved = set(candidates)
    for colliding in candidates.values():
        for base, identity, label, entries in colliding:
            if len(colliding) > 1:
                suffix = key(json.dumps(identity))
                candidate = f"{base} ({suffix[:12]})"
                index = 2
                while candidate.casefold() in reserved:
                    candidate = f"{base} ({suffix[:12]}-{index})"
                    index += 1
                base = candidate
                reserved.add(base.casefold())
            lines = [START, f"# {markdown_line(label)}", "", *render(entries, config.headings), END, ""]
            notes[f"{base}.md"] = "\n".join(lines)
    return notes


def default_folder() -> str | None:
    return os.environ.get("BOMBADIL_OBSIDIAN_VAULT") or None


def export_roots() -> tuple[Path, ...]:
    roots = allowed_roots()
    default = default_folder()
    if default and Path(default).is_absolute():
        roots = (*roots, Path(default).resolve())
    return tuple(dict.fromkeys(roots))


def check_directory(path: Path) -> None:
    if not any(path.is_relative_to(root) for root in export_roots()):
        raise ValueError(f"{path} is outside the configured server locations.")
    nearest = Path("/")
    for folder in (*reversed(path.parents), path):
        if folder.is_symlink():
            raise ValueError(f"Symbolic links are unsupported in export paths: {folder}")
        if not folder.exists():
            break
        if not folder.is_dir() or not os.access(folder, os.X_OK):
            raise ValueError(f"Cannot traverse export folder: {folder}")
        nearest = folder
    if not os.access(nearest, os.R_OK | os.W_OK | os.X_OK):
        raise ValueError(f"Read, write and traversal access required: {nearest}")


def validate_settings(conn: sqlite3.Connection, config: ExportSettings) -> None:
    root, parts = template_parts(config.filename_template)
    notes = build_notes(conn, config, parts)
    tracked = {Path(row["vault"]) / row["path"] for row in conn.execute("SELECT vault, path FROM obsidian_notes")}
    targets = set(notes)
    if "{" not in config.filename_template:
        targets.add(parts[0])
    for relative in targets:
        path = safe_path(root, relative)
        if any(str(parent) in targets for parent in Path(relative).parents):
            raise ValueError(f"A note also occupies a required folder: {path}")
        check_directory(path.parent)
        if path.exists():
            if path not in tracked or not path.is_file() or not os.access(path, os.R_OK | os.W_OK):
                raise ValueError(f"An existing file or folder conflicts with the export: {path}")
            note_bytes(root, relative)


def reader_vault(conn: sqlite3.Connection) -> Path:
    stored = stored_config(conn)
    return Path(stored["synced_folder"]) if stored.get("synced_folder") else template_parts(settings(conn).filename_template)[0]


def safe_path(root: Path, relative: str) -> Path:
    parts = relative_parts(relative)
    check_directory(root)
    path = root
    for part in parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("Symbolic links are unsupported in export paths.")
    return path


def read_note(path: Path) -> str | None:
    try:
        if not path.is_file() and path.exists():
            raise ValueError("The destination is occupied by a non-file.")
        return path.read_bytes().decode()
    except FileNotFoundError:
        return None
    except UnicodeError as exc:
        raise ValueError("The destination is occupied by a non-UTF-8 file.") from exc


def prune_empty_parents(root: Path, path: Path) -> None:
    for folder in path.parents:
        if folder == root:
            break
        try:
            folder.rmdir()
        except FileNotFoundError:
            continue
        except OSError:
            break


def create_directories(path: Path) -> None:
    if not path.exists():
        create_directories(path.parent)
        path.mkdir()
        if os.geteuid() == 0:
            parent = path.parent.stat()
            os.chown(path, parent.st_uid, parent.st_gid)


def replace_note(path: Path, content: str, previous: str | None) -> None:
    if content == previous:
        return
    create_directories(path.parent)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
            temp = Path(file.name)
            file.write(content.encode())
            owner = (path if previous is not None else path.parent).stat()
            if os.geteuid() == 0:
                os.fchown(file.fileno(), owner.st_uid, owner.st_gid)
            os.fchmod(file.fileno(), owner.st_mode & 0o777 if previous is not None else 0o644)
            file.flush()
            os.fsync(file.fileno())
        if read_note(path) != previous:
            raise ValueError("The note changed during sync.")
        if previous is None:
            os.link(temp, path)
        else:
            os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def reconcile(conn: sqlite3.Connection, *, automatic: bool = False) -> None:
    with LOCK:
        config = settings(conn)
        if not config.enabled or (automatic and not config.automated):
            return
        errors = []
        try:
            root, parts = template_parts(config.filename_template)
            notes = build_notes(conn, config, parts)
            tracked = {row["path"] for row in conn.execute("SELECT path FROM obsidian_notes WHERE vault = ?", (str(root),))}
            other_notes = {
                Path(row["vault"]) / row["path"]: (row["vault"], row["path"])
                for row in conn.execute("SELECT vault, path FROM obsidian_notes WHERE vault != ?", (str(root),))
            }
            # Finish writing destinations before retiring paths that may still hold moved highlights.
            for paths in (sorted(notes), sorted(tracked - notes.keys())):
                if errors:
                    break
                for relative in paths:
                    try:
                        path = safe_path(root, relative)
                        previous = read_note(path)
                        managed = notes.get(relative)
                        if previous is None:
                            if managed is None:
                                prune_empty_parents(root, path)
                            else:
                                replace_note(path, managed, None)
                        elif relative not in tracked and path not in other_notes and previous != managed:
                            raise ValueError("An existing note occupies this path.")
                        elif len(MARKERS.findall(previous)) != 2 or not (section := SECTION.search(previous)):
                            raise ValueError("The managed section markers are missing or damaged.")
                        elif managed is not None:
                            replace_note(path, previous[:section.start()] + managed + previous[section.end():], previous)
                        else:
                            remaining = previous[:section.start()] + previous[section.end():]
                            if remaining.strip():
                                replace_note(path, remaining, previous)
                            elif read_note(path) == previous:
                                path.unlink()
                                prune_empty_parents(root, path)
                            else:
                                raise ValueError("The note changed during sync.")
                        if managed is None:
                            conn.execute("DELETE FROM obsidian_notes WHERE vault = ? AND path = ?", (str(root), relative))
                        else:
                            if path in other_notes:
                                conn.execute("DELETE FROM obsidian_notes WHERE vault = ? AND path = ?", other_notes[path])
                            conn.execute("INSERT OR IGNORE INTO obsidian_notes VALUES (?, ?)", (str(root), relative))
                        conn.commit()
                    except (OSError, ValueError) as exc:
                        errors.append(f"{relative} — {exc}")
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
        if not errors:
            conn.execute("UPDATE obsidian_settings SET config = json_set(config, '$.synced_folder', ?) WHERE id = 1",
                         (str(root),))
        conn.execute(
            "UPDATE obsidian_settings SET synced_at = ?, errors = ? WHERE id = 1",
            (datetime.now(timezone.utc).isoformat(), json.dumps(errors)),
        )
        conn.commit()


def synced_notes(conn: sqlite3.Connection) -> dict[str, str] | None:
    config = settings(conn)
    if not config.enabled:
        return None
    root = reader_vault(conn)
    status = conn.execute("SELECT synced_at, errors FROM obsidian_settings WHERE id = 1").fetchone()
    if config.automated and (not status["synced_at"] or json.loads(status["errors"])):
        raise ValueError("The Markdown export has pending changes or errors. Check its sync status.")
    paths = [row["path"] for row in conn.execute("SELECT path FROM obsidian_notes WHERE vault = ?", (str(root),))]
    return {path: path for path in paths}


def note_bytes(root: Path, path: str) -> bytes:
    body = read_note(safe_path(root, path))
    if body is None or len(MARKERS.findall(body)) != 2 or not SECTION.search(body):
        raise ValueError("A tracked note is unavailable or its managed section is damaged.")
    return body.encode()
