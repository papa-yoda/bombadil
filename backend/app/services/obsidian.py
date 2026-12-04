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
from uuid import UUID, uuid5

from pydantic import BaseModel, Field

from app.services.integrations import allowed_roots

START = "<!-- bombadil:highlights:start -->"
END = "<!-- bombadil:highlights:end -->"
PLAIN_END = "<!-- bombadil:export:end -->"
SECTION = re.compile(r"^" + re.escape(START) + r"\r?\n.*?^" + re.escape(END) + r"(?:\r?\n|$)", re.M | re.S)
MARKERS = re.compile(r"^(?:" + re.escape(START) + "|" + re.escape(END) + r")\r?$", re.M)
# A generated section uses one format throughout, including when reading legacy exports.
EXPORT_SECTION = re.compile(
    r"^# [^\r\n]+\r?\n\r?\nBy [^\r\n]+\r?\n\r?\n"
    r"(?P<highlights>(?:“[^\r\n]*”\r?\n(?:\t— [^\r\n]+\r?\n)?"
    r"(?:\^[a-zA-Z0-9-]+\r?\n)?(?:\r?\n(?:- Note: [^\r\n]*\r?\n"
    r"(?:- Source: [^\r\n]*\r?\n)?|- Source: [^\r\n]*\r?\n))?\r?\n)+"
    rf"{re.escape(PLAIN_END)}(?:\r?\n|$)(?:\r?\n)?"
    r"|(?:> “[^\r\n]*”\r?\n(?:> \t— [^\r\n]+\r?\n)?"
    r"(?:>\r?\n)?(?:> - Note: [^\r\n]*\r?\n)?(?:> - Source: [^\r\n]*\r?\n)?"
    r"\r?\n(?:\^[a-zA-Z0-9-]+\r?\n\r?\n)?)+"
    r"|(?:- “[^\r\n]*\r?\n  id:: [0-9a-f-]{36}\r?\n"
    r"(?:  - Note: [^\r\n]*\r?\n)?(?:  - Source: [^\r\n]*\r?\n)?\r?\n)+"
    r")?",
    re.M,
)


def managed_section(body: str, *, active: bool = True) -> re.Match[str]:
    markers = MARKERS.findall(body)
    pattern = SECTION if markers else EXPORT_SECTION
    matches = list(pattern.finditer(body))
    if len(matches) == 1 and (
        len(markers) == 2 if markers else (matches[0]["highlights"] or not active)
    ):
        return matches[0]
    raise ValueError("The managed section is missing, damaged, or ambiguous.")


LOCK = RLock()
WAKE = Event()
BOOK_METADATA_FIELDS = frozenset({"author", "title"})


class ExportSettings(BaseModel):
    enabled: bool = False
    automated: bool = True
    add_stable_id: bool = False
    stable_id_format: Literal["obsidian", "logseq"] = "obsidian"
    root_folder: str = Field(default="", max_length=4096)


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


def relative_parts(value: str) -> list[str]:
    if not value:
        return []
    parts = value.rstrip("/").split("/")
    for part in parts:
        if part.casefold() in ("", ".", "..", ".obsidian", ".git", ".trash") or re.search(r'[\x00-\x1f<>:"\\|?*{}]', part):
            raise ValueError("Use valid path components.")
        if len(part.encode()) > 180:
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


def render_header(book: sqlite3.Row) -> str:
    title = markdown_line(book["title"].strip() or "Untitled")
    author = markdown_line((book["author"] or "").strip() or "Unknown author")
    return f"# {title}\n\nBy {author}\n\n"


def render(rows: list[sqlite3.Row], block_format: str | None, namespace: UUID | None) -> str:
    lines = []
    for row in rows:
        quote = f'“{markdown_line(row["quote"])}”'
        location = (row["location"] or "").strip()
        citation = ""
        if location:
            chapter, separator, page = location.rpartition(" · Page ")
            if separator:
                citation = f"*{markdown_line(chapter)}* · Page {markdown_line(page)}"
            elif location.startswith("Page "):
                citation = markdown_line(location)
            else:
                citation = f"*{markdown_line(location)}*"
        if namespace is not None:
            suffix = f" — {citation}" if citation else ""
            lines.append(f"- {quote}{suffix}")
            block_id = uuid5(namespace, f'highlight-{row["id"]}')
            lines.append(f"  id:: {block_id}")
            for field, label in (("note", "Note"), ("source_url", "Source")):
                if row[field]:
                    lines.append(f"  - {label}: {markdown_line(row[field])}")
        else:
            lines.append(quote)
            if citation:
                lines.append(f"\t— {citation}")
            if block_format == "obsidian":
                lines.append(f'^highlight-{row["id"]}')
            if row["note"] or row["source_url"]:
                lines.append("")
            for field, label in (("note", "Note"), ("source_url", "Source")):
                if row[field]:
                    lines.append(f"- {label}: {markdown_line(row[field])}")
        lines.append("")
    if namespace is None:
        # Plain quotes can look identical to personal text that follows the export.
        lines.extend([PLAIN_END, ""])
    return render_header(rows[0]) + "\n".join([*lines, ""])


def build_notes(conn: sqlite3.Connection, *, save_paths: bool = False) -> dict[str, str]:
    config = settings(conn)
    block_format = config.stable_id_format if config.add_stable_id else None
    namespace = None
    if block_format == "logseq":
        namespace = UUID(conn.execute("SELECT namespace FROM obsidian_block_namespace WHERE id = 1").fetchone()[0])
    groups = defaultdict(list)
    for row in conn.execute("""
        SELECT b.id AS book, b.title, b.author, h.id, h.quote, h.note, h.location, h.source_url
        FROM highlights h JOIN books b ON b.id = h.book_id
        ORDER BY b.id, COALESCE(h.highlighted_at, h.created_at), h.id
    """):
        groups[row["book"]].append(row)

    paths = dict(conn.execute("SELECT book_id, path FROM obsidian_book_paths"))
    # Logseq OG identifies pages by basename even when their folders differ.
    reserved = {Path(path).name.casefold() for path in paths.values()}
    notes = {}
    for book, rows in groups.items():
        if book not in paths:
            author = filename((rows[0]["author"] or "").strip() or "Unknown author")
            title = filename(rows[0]["title"].strip() or "Untitled")
            name = f"{title}.md"
            suffix = 2
            while name.casefold() in reserved:
                name = f"{title} ({suffix}).md"
                suffix += 1
            reserved.add(name.casefold())
            paths[book] = f"{author}/{name}"
            if save_paths:
                conn.execute("INSERT INTO obsidian_book_paths (book_id, path) VALUES (?, ?)",
                             (book, paths[book]))
        notes[paths[book]] = render(rows, block_format, namespace)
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


def export_folder(value: str) -> Path:
    if not value.startswith("/"):
        raise ValueError("Enter an absolute export folder on the Bombadil server.")
    relative_parts(value[1:])
    root = Path(value)
    check_directory(root)
    return root


def validate_settings(conn: sqlite3.Connection, config: ExportSettings) -> None:
    root = export_folder(config.root_folder)
    tracked = {Path(row["vault"]) / row["path"]: row["active"]
               for row in conn.execute("SELECT vault, path, active FROM obsidian_notes")}
    for relative in build_notes(conn):
        path = safe_path(root, relative)
        check_directory(path.parent)
        if path.exists():
            if path not in tracked or not path.is_file() or not os.access(path, os.R_OK | os.W_OK):
                raise ValueError(f"An existing file or folder conflicts with the export: {path}")
            note_bytes(root, relative, active=tracked[path])


def reader_vault(conn: sqlite3.Connection) -> Path:
    stored = stored_config(conn)
    return export_folder(stored.get("synced_folder") or settings(conn).root_folder)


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
        successful_paths = []
        try:
            root = export_folder(config.root_folder)
            with conn:
                notes = build_notes(conn, save_paths=True)
            assigned = {row["path"]: row for row in conn.execute(
                "SELECT path, title, author FROM obsidian_book_paths JOIN books ON books.id = book_id"
            )}
            tracked = dict(conn.execute("SELECT path, active FROM obsidian_notes WHERE vault = ?", (str(root),)))
            other_notes = {
                Path(row["vault"]) / row["path"]: (row["vault"], row["path"], row["active"])
                for row in conn.execute("SELECT vault, path, active FROM obsidian_notes WHERE vault != ?", (str(root),))
            }
            # Finish writing destinations before retiring paths that may still hold moved highlights.
            for paths in (sorted(notes), sorted(tracked.keys() - notes.keys())):
                if errors:
                    break
                for relative in paths:
                    try:
                        path = safe_path(root, relative)
                        previous = read_note(path)
                        managed = notes.get(relative)
                        keep_empty = False
                        if previous is None:
                            if managed is None:
                                prune_empty_parents(root, path)
                            else:
                                replace_note(path, managed, None)
                        elif relative not in tracked and path not in other_notes and previous != managed:
                            raise ValueError("An existing note occupies this path.")
                        else:
                            active = tracked.get(relative, other_notes[path][2] if path in other_notes else True)
                            section = managed_section(previous, active=active)
                            before, after = previous[:section.start()], previous[section.end():]
                            if managed is not None:
                                replace_note(path, before + managed + after, previous)
                            elif (before + after).strip():
                                keep_empty = relative in assigned
                                replacement = render_header(assigned[relative]) if keep_empty else ""
                                replace_note(path, before + replacement + after, previous)
                            elif read_note(path) == previous:
                                path.unlink()
                                prune_empty_parents(root, path)
                            else:
                                raise ValueError("The note changed during sync.")
                        if managed is None and not keep_empty:
                            conn.execute("DELETE FROM obsidian_notes WHERE vault = ? AND path = ?", (str(root), relative))
                        else:
                            if path in other_notes:
                                conn.execute("DELETE FROM obsidian_notes WHERE vault = ? AND path = ?", other_notes[path][:2])
                            conn.execute("""
                                INSERT INTO obsidian_notes (vault, path, active) VALUES (?, ?, ?)
                                ON CONFLICT(vault, path) DO UPDATE SET active = excluded.active
                                """, (str(root), relative, not keep_empty))
                        conn.commit()
                        if managed is not None:
                            successful_paths.append(relative)
                    except (OSError, ValueError) as exc:
                        errors.append(f"{relative} — {exc}")
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
        if not errors:
            conn.execute("UPDATE obsidian_settings SET config = json_set(config, '$.synced_folder', ?) WHERE id = 1",
                         (str(root),))
        conn.execute(
            "UPDATE obsidian_settings SET synced_at = ?, errors = ?, successful_paths = ? WHERE id = 1",
            (datetime.now(timezone.utc).isoformat(), json.dumps(errors), json.dumps(successful_paths)),
        )
        conn.commit()


def synced_notes(conn: sqlite3.Connection) -> dict[str, str] | None:
    config = settings(conn)
    if not config.enabled:
        return None
    status = conn.execute("SELECT synced_at, errors FROM obsidian_settings WHERE id = 1").fetchone()
    if json.loads(status["errors"]) or (config.automated and not status["synced_at"]):
        raise ValueError("The Markdown export has pending changes or errors. Check its sync status.")
    root = reader_vault(conn)
    paths = [row["path"] for row in conn.execute("SELECT path FROM obsidian_notes WHERE vault = ? AND active", (str(root),))]
    return {path: path for path in paths}


def note_bytes(root: Path, path: str, *, active: bool = True) -> bytes:
    body = read_note(safe_path(root, path))
    if body is None:
        raise ValueError("A tracked note is unavailable or its managed section is damaged.")
    managed_section(body, active=active)
    return body.encode()
