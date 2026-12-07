from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import tempfile
from pathlib import Path
from typing import BinaryIO, Literal
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from app import database
from app.services.koreader import enqueue_after_upload

StorageBackend = Literal["builtin"]
CHUNK_SIZE = 1024 * 1024
EBOOK_MEDIA_TYPES = {
    "epub": "application/epub+zip",
    "pdf": "application/pdf",
    "mobi": "application/x-mobipocket-ebook",
    "azw3": "application/vnd.amazon.ebook",
    "cbz": "application/vnd.comicbook+zip",
    "cbr": "application/vnd.comicbook-rar",
    "fb2": "application/x-fictionbook+xml",
}
DELIVERY_FORMATS = {"epub", "cbz", "cbr"}
logger = logging.getLogger(__name__)


def storage_backend(conn: sqlite3.Connection) -> StorageBackend:
    return "builtin"


def storage_directory() -> Path:
    return Path(database.DB_PATH).resolve().parent / "ebooks"


def stored_ebook(conn: sqlite3.Connection, book_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM stored_ebooks WHERE book_id = ?", (book_id,)).fetchone()


def ebook_path(ebook: sqlite3.Row) -> Path:
    return _content_path(ebook["book_id"], ebook["sha256"], ebook["fmt"])


def _content_path(book_id: int, digest: str, fmt: str) -> Path:
    return storage_directory() / f"{book_id}-{digest}.{fmt}"


def discard_file(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not remove unused ebook file %s", path.name, exc_info=True)


def _validate_epub(path: Path) -> None:
    try:
        with ZipFile(path) as archive:
            mimetype = archive.getinfo("mimetype")
            if mimetype.file_size == 20 and archive.read(mimetype) == b"application/epub+zip":
                return
    except (BadZipFile, KeyError, RuntimeError, NotImplementedError):
        pass
    raise ValueError("Choose a valid EPUB file.")


def _validate_cbz(path: Path) -> None:
    try:
        with ZipFile(path) as archive:
            if any(not entry.is_dir() and Path(entry.filename).suffix.lower() in
                   {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".jpx", ".jp2", ".jxr", ".pnm"}
                   for entry in archive.infolist()):
                return
    except BadZipFile:
        pass
    raise ValueError("Choose a valid CBZ archive containing comic pages.")


def _validate_cbr(path: Path) -> None:
    with path.open("rb") as archive:
        signature = archive.read(8)
    if not signature.startswith((b"Rar!\x1a\x07\x00", b"Rar!\x1a\x07\x01\x00")):
        raise ValueError("Choose a CBR file in RAR format.")


def save_ebook(
    conn: sqlite3.Connection,
    book_id: int,
    filename: str,
    source: BinaryIO,
    *,
    fmt: str = "epub",
    source_mtime_ns: int | None = None,
    commit: bool = True,
) -> sqlite3.Row:
    previous = stored_ebook(conn, book_id)
    directory = storage_directory()
    directory.mkdir(parents=True, exist_ok=True)
    filename = Path(filename.replace("\\", "/")).name
    digest = hashlib.sha256()
    size = 0
    temp_path = None
    published = None

    try:
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as temp:
            temp_path = Path(temp.name)
            while chunk := source.read(CHUNK_SIZE):
                digest.update(chunk)
                size += len(chunk)
                temp.write(chunk)
            temp.flush()
            os.fsync(temp.fileno())
        if source_mtime_ns is None:
            validator = {"epub": _validate_epub, "cbz": _validate_cbz, "cbr": _validate_cbr}[fmt]
            validator(temp_path)
        checksum = digest.hexdigest()
        path = _content_path(book_id, checksum, fmt)
        same_content = previous is not None and previous["sha256"] == checksum and previous["fmt"] == fmt
        if not same_content or not path.is_file():
            temp_path.replace(path)
            published = path

        ebook_id = previous["id"] if same_content else uuid4().hex
        if previous is not None and not same_content:
            conn.execute("DELETE FROM koreader_deliveries WHERE ebook_id = ?", (previous["id"],))
        conn.execute(
            """INSERT INTO stored_ebooks (id, book_id, filename, size_bytes, sha256, fmt, source_mtime_ns)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(book_id) DO UPDATE SET id=excluded.id, filename=excluded.filename,
                   size_bytes=excluded.size_bytes, sha256=excluded.sha256, fmt=excluded.fmt,
                   source_mtime_ns=excluded.source_mtime_ns""",
            (ebook_id, book_id, filename, size, checksum, fmt, source_mtime_ns),
        )
        conn.execute("DELETE FROM ebook_formats WHERE book_id = ? AND fmt = ?", (book_id, fmt))
        if source_mtime_ns is None:
            enqueue_after_upload(conn, ebook_id)
        if commit:
            conn.commit()
    except Exception:
        conn.rollback()
        if published is not None and (previous is None or published != ebook_path(previous)):
            discard_file(published)
        raise
    finally:
        if temp_path is not None:
            discard_file(temp_path)

    if commit and previous is not None and not same_content:
        discard_file(ebook_path(previous))
    return stored_ebook(conn, book_id)
