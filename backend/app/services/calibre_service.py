from __future__ import annotations

from contextlib import closing
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

import zipfile

import httpx

from app.services.catalog_matching import catalog_match_rank, search_text
from app.services.integrations import active_folder

logger = logging.getLogger(__name__)

CALIBRE_FILE_UID = int(os.environ.get("CALIBRE_FILE_UID", "1000"))
CALIBRE_FILE_GID = int(os.environ.get("CALIBRE_FILE_GID", "1000"))
CALIBREDB = "calibredb"


def _library_path() -> Path:
    path = active_folder("ebook-library")
    if path is None:
        raise RuntimeError("Ebook library is disabled or has no accessible folder.")
    return path


def calibre_available() -> bool:
    path = active_folder("ebook-library")
    return path is not None and (path / "metadata.db").is_file()


def _get_book_dir(calibre_id: int) -> Path | None:
    """Get the directory for a Calibre book."""
    conn = _get_calibre_conn()
    try:
        row = conn.execute("SELECT path FROM books WHERE id = ?", (calibre_id,)).fetchone()
        if not row:
            return None
        return _library_path() / row["path"]
    finally:
        conn.close()


def _fix_ownership(calibre_id: int) -> None:
    """Chown a book's directory and author directory to CALIBRE_FILE_UID:GID so CWA can manage it."""
    book_dir = _get_book_dir(calibre_id)
    if not book_dir or not book_dir.exists():
        return
    for p in book_dir.iterdir():
        try:
            os.chown(p, CALIBRE_FILE_UID, CALIBRE_FILE_GID)
        except OSError:
            logger.debug("Could not chown %s", p)
    try:
        os.chown(book_dir, CALIBRE_FILE_UID, CALIBRE_FILE_GID)
    except OSError:
        logger.debug("Could not chown %s", book_dir)
    # Also fix the author directory (parent of book dir)
    author_dir = book_dir.parent
    if author_dir != _library_path():
        try:
            os.chown(author_dir, CALIBRE_FILE_UID, CALIBRE_FILE_GID)
        except OSError:
            logger.debug("Could not chown %s", author_dir)


def _run_calibre_command(program: str, *args: str, timeout: int) -> subprocess.CompletedProcess[str]:
    executable = shutil.which(program)
    if executable is None:
        raise RuntimeError(f"Calibre command '{program}' is missing. Install Calibre on the Bombadil backend and retry.")

    cmd = [executable, *args]
    env = os.environ.copy()
    if wrapper := shutil.which("xvfb-run"):
        cmd = [wrapper, "-a", *cmd]
    else:
        env.setdefault("QT_QPA_PLATFORM", "offscreen")
    return subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=timeout)


def _run_calibredb(*args: str) -> subprocess.CompletedProcess[str]:
    """Run a calibredb command with the library path."""
    result = _run_calibre_command(CALIBREDB, *args, "--library-path", str(_library_path()), timeout=120)
    if result.returncode != 0:
        logger.error("calibredb error: %s", result.stderr)
        raise RuntimeError(f"calibredb failed: {result.stderr.strip()}")
    return result


def _get_calibre_conn() -> sqlite3.Connection:
    """Open a read-only connection to Calibre's metadata.db."""
    db_path = (_library_path() / "metadata.db").resolve()
    conn = sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


# --- Read operations (direct SQLite, read-only) ---


def search_calibre_books(query: str) -> list[dict]:
    """Search Calibre library by title or author."""
    if not calibre_available():
        return []
    normalized_query = search_text(query)
    if query.strip() and not normalized_query:
        return []
    with closing(_get_calibre_conn()) as conn:
        conn.create_function(
            "catalog_rank",
            2,
            lambda title, author: catalog_match_rank(normalized_query, title or "", (author or "",)),
            deterministic=True,
        )
        rows = conn.execute(
            """
            SELECT b.id, b.title, b.author_sort as author, b.path,
                   b.has_cover, r.rating,
                   (SELECT group_concat(format, ',') FROM data WHERE book = b.id) AS formats
            FROM books b
            LEFT JOIN books_ratings_link brl ON b.id = brl.book
            LEFT JOIN ratings r ON brl.rating = r.id
            WHERE ? = '' OR catalog_rank(b.title, b.author_sort) > 0
            ORDER BY catalog_rank(b.title, b.author_sort) DESC, b.title COLLATE NOCASE, b.id
            """,
            (normalized_query,),
        ).fetchall()
        return [{**row, "formats": sorted(set(row["formats"].split(","))) if row["formats"] else []} for row in rows]


def get_calibre_book(calibre_id: int) -> dict | None:
    """Get a single Calibre book by ID."""
    if not calibre_available():
        return None
    conn = _get_calibre_conn()
    try:
        row = conn.execute(
            """
            SELECT b.id, b.title, b.author_sort as author, b.path,
                   b.has_cover, r.rating
            FROM books b
            LEFT JOIN books_ratings_link brl ON b.id = brl.book
            LEFT JOIN ratings r ON brl.rating = r.id
            WHERE b.id = ?
            """,
            (calibre_id,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_book_formats(calibre_id: int) -> list[str]:
    """Get available formats for a Calibre book (e.g. ['EPUB', 'PDF'])."""
    if not calibre_available():
        return []
    conn = _get_calibre_conn()
    try:
        rows = conn.execute(
            "SELECT format FROM data WHERE book = ? ORDER BY format",
            (calibre_id,),
        ).fetchall()
        return [r["format"] for r in rows]
    finally:
        conn.close()


def get_book_file_path(calibre_id: int, fmt: str) -> Path | None:
    """Get the full filesystem path for a book file of a given format."""
    if not calibre_available():
        return None
    conn = _get_calibre_conn()
    try:
        row = conn.execute(
            """
            SELECT d.name, d.format, b.path
            FROM data d JOIN books b ON d.book = b.id
            WHERE d.book = ? AND d.format = ?
            """,
            (calibre_id, fmt.upper()),
        ).fetchone()
        if not row:
            return None
        return _library_path() / row["path"] / f"{row['name']}.{row['format'].lower()}"
    finally:
        conn.close()


def get_cover_path(calibre_id: int) -> Path | None:
    """Get the cover image path for a Calibre book."""
    if not calibre_available():
        return None
    conn = _get_calibre_conn()
    try:
        row = conn.execute(
            "SELECT path, has_cover FROM books WHERE id = ?",
            (calibre_id,),
        ).fetchone()
        if not row or not row["has_cover"]:
            return None
        cover = _library_path() / row["path"] / "cover.jpg"
        return cover if cover.exists() else None
    finally:
        conn.close()


def list_book_files() -> list[tuple[int, str, Path]]:
    """Return library filenames and paths for all stored formats."""
    if not calibre_available():
        return []
    conn = _get_calibre_conn()
    try:
        rows = conn.execute(
            """SELECT b.id, b.title, b.path, d.name, d.format
               FROM data d JOIN books b ON d.book = b.id"""
        ).fetchall()
    finally:
        conn.close()
    return [
        (row["id"], row["title"], _library_path() / row["path"] / f"{row['name']}.{row['format'].lower()}")
        for row in rows
    ]


# --- Write operations (via calibredb CLI) ---


def add_book_to_calibre(file_path: Path, metadata: dict) -> int:
    """Add a book file to Calibre and return the new calibre_id."""
    marker = metadata.get("sync_tag")
    if marker:
        with closing(_get_calibre_conn()) as remote:
            previous = remote.execute("""SELECT l.book FROM books_tags_link l JOIN tags t ON l.tag=t.id
                                         WHERE t.name=?""", (marker,)).fetchone()
        if previous:
            _set_metadata(previous[0], metadata)
            return previous[0]
    options = ["--tags", marker, "--duplicates"] if marker else []
    result = _run_calibredb("add", *options, str(file_path))

    # Parse output to get new book ID
    # Output looks like: "Added book ids: 42"
    match = re.search(r"Added book ids:\s*(\d+)", result.stdout)
    if not match:
        raise RuntimeError(f"Could not parse calibredb add output: {result.stdout}")

    calibre_id = int(match.group(1))

    # Set metadata
    _set_metadata(calibre_id, metadata)
    _rebuild_epub_toc(calibre_id)
    _fix_ownership(calibre_id)

    return calibre_id


def _set_metadata(calibre_id: int, metadata: dict) -> None:
    """Set metadata fields on a Calibre book."""
    fields: list[str] = []

    if title := metadata.get("title"):
        fields.extend(["--field", f"title:{title}"])

    if author := metadata.get("author"):
        fields.extend(["--field", f"authors:{author}"])

    if (rating := metadata.get("rating")) is not None:
        fields.extend(["--field", f"rating:{rating}"])

    # Build tags from status and lists
    tags = [metadata["sync_tag"]] if metadata.get("sync_tag") else []
    if status := metadata.get("status"):
        tags.append(f"status:{status}")
    for lst in metadata.get("lists", []):
        tags.append(f"list:{lst}")
    if tags:
        fields.extend(["--field", f"tags:{','.join(tags)}"])

    if isbn := metadata.get("isbn"):
        fields.extend(["--field", f"identifiers:isbn:{isbn}"])

    if notes := metadata.get("notes"):
        fields.extend(["--field", f"comments:{notes}"])

    if fields:
        _run_calibredb("set_metadata", str(calibre_id), *fields)

    # Set cover if available
    cover_url = metadata.get("cover_url")
    if cover_url:
        _set_cover_from_url(calibre_id, cover_url)


def _epub_has_toc(epub_path: Path) -> bool:
    """Check if an EPUB file already contains a table of contents (NCX or Nav)."""
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            names = zf.namelist()
            # EPUB2: check for NCX file with navPoint entries
            for name in names:
                if name.lower().endswith(".ncx"):
                    ncx_data = zf.read(name)
                    if b"<navPoint" in ncx_data:
                        return True
            # EPUB3: check for nav document with toc entries
            for name in names:
                if name.lower().endswith((".xhtml", ".html", ".htm")):
                    data = zf.read(name)
                    # Look for <nav epub:type="toc"> which indicates EPUB3 nav
                    if b'epub:type="toc"' in data or b"epub:type='toc'" in data:
                        return True
    except Exception:
        logger.debug("Could not inspect EPUB TOC for %s", epub_path, exc_info=True)
    return False


def _rebuild_epub_toc(calibre_id: int) -> None:
    """Regenerate the EPUB's table of contents from document headings, only if no TOC exists."""
    epub_path = get_book_file_path(calibre_id, "EPUB")
    if not epub_path or not epub_path.exists():
        logger.debug("No EPUB file for calibre book %d, skipping TOC rebuild", calibre_id)
        return
    if _epub_has_toc(epub_path):
        logger.info("EPUB for calibre book %d already has a TOC, skipping rebuild", calibre_id)
        return
    try:
        with tempfile.NamedTemporaryFile(suffix=".epub", delete=False) as tmp:
            tmp_path = tmp.name
        result = _run_calibre_command(
            "ebook-convert",
            str(epub_path), tmp_path,
            "--use-auto-toc",
            "--level1-toc=//h:h1",
            "--level2-toc=//h:h2",
            "--level3-toc=//h:h3",
            "--no-default-epub-cover",
            timeout=300,
        )
        if result.returncode != 0:
            logger.warning("TOC rebuild failed for book %d: %s", calibre_id, result.stderr)
        else:
            shutil.move(tmp_path, epub_path)
            logger.info("Rebuilt EPUB TOC for calibre book %d", calibre_id)
    except Exception:
        logger.warning("Failed to rebuild EPUB TOC for calibre book %d", calibre_id, exc_info=True)
    finally:
        Path(tmp_path).unlink(missing_ok=True)


def _embed_cover_in_epub(calibre_id: int, cover_path: str) -> None:
    """Embed a cover image into the book's EPUB file using ebook-polish."""
    epub_path = get_book_file_path(calibre_id, "EPUB")
    if not epub_path or not epub_path.exists():
        logger.debug("No EPUB file for calibre book %d, skipping cover embed", calibre_id)
        return
    try:
        result = _run_calibre_command(
            "ebook-polish", "--cover", cover_path, str(epub_path), str(epub_path), timeout=120,
        )
        if result.returncode != 0:
            logger.warning("ebook-polish cover embed failed for book %d: %s", calibre_id, result.stderr)
        else:
            logger.info("Embedded cover into EPUB for calibre book %d", calibre_id)
    except Exception:
        logger.warning("Failed to embed cover in EPUB for calibre book %d", calibre_id, exc_info=True)


def _set_cover_from_url(calibre_id: int, url: str) -> None:
    """Download a cover image, set it on a Calibre book, and embed into EPUB."""
    try:
        resp = httpx.get(url, timeout=30, follow_redirects=True)
        resp.raise_for_status()
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
            tmp.write(resp.content)
            tmp_path = tmp.name
        try:
            _run_calibredb("set_metadata", str(calibre_id), "--field", f"cover:{tmp_path}")
            _embed_cover_in_epub(calibre_id, tmp_path)
            _fix_ownership(calibre_id)
        finally:
            Path(tmp_path).unlink(missing_ok=True)
    except Exception:
        logger.warning("Failed to set cover for calibre book %d from %s", calibre_id, url)


def sync_metadata_to_calibre(calibre_id: int, book: dict) -> None:
    """Sync reading tracker metadata to Calibre."""
    if not calibre_available():
        return
    _set_metadata(calibre_id, book)


def remove_format_from_calibre(calibre_id: int, fmt: str) -> None:
    """Remove a format, or the entire Calibre book when it was the last format."""
    if not calibre_available():
        return
    _run_calibredb("remove_format", str(calibre_id), fmt.upper())
    remaining = get_book_formats(calibre_id)
    if not remaining:
        _run_calibredb("remove", str(calibre_id))


def remove_from_calibre(calibre_id: int) -> None:
    """Remove a book from Calibre."""
    if not calibre_available():
        return
    _run_calibredb("remove", str(calibre_id))
