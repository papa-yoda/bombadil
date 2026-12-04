from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from typing import BinaryIO, Literal
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from app import database
from app.services.integrations import get_settings
from app.services.koreader import enqueue_after_upload

StorageBackend = Literal["builtin", "calibre"]
CHUNK_SIZE = 1024 * 1024
logger = logging.getLogger(__name__)


def storage_backend(conn: sqlite3.Connection) -> StorageBackend:
    row = conn.execute("SELECT backend FROM ebook_storage_settings WHERE id = 1").fetchone()
    if row:
        return row[0]
    calibre = get_settings("ebook-library", conn)
    if calibre.enabled and calibre.effective_folder:
        if (Path(calibre.effective_folder) / "metadata.db").is_file() or conn.execute(
            "SELECT 1 FROM books WHERE calibre_id IS NOT NULL LIMIT 1",
        ).fetchone():
            return "calibre"
    return "builtin"


def change_storage(conn: sqlite3.Connection, backend: StorageBackend) -> None:
    conn.execute(
        """INSERT INTO ebook_storage_settings (id, backend) VALUES (1, ?)
           ON CONFLICT(id) DO UPDATE SET backend = excluded.backend""",
        (backend,),
    )
    conn.commit()


def initialize_storage() -> None:
    with closing(sqlite3.connect(database.DB_PATH)) as conn:
        conn.execute(
            "INSERT OR IGNORE INTO ebook_storage_settings (id, backend) VALUES (1, ?)",
            (storage_backend(conn),),
        )
        settings = get_settings("ebook-library", conn)
        if settings.enabled:
            conn.execute("INSERT OR IGNORE INTO integration_settings(integration,enabled,folder) VALUES ('ebook-library',1,?)", (settings.folder,))
        if storage_backend(conn) == "calibre" and settings.effective_folder:
            conn.execute("""INSERT OR IGNORE INTO calibre_entries(library,remote_id,state,book_id)
                            SELECT ?,calibre_id,'legacy',id FROM books WHERE calibre_id IS NOT NULL""", (settings.effective_folder,))
            conn.execute("UPDATE ebook_storage_settings SET backend='builtin' WHERE id=1")
        conn.commit()


def storage_directory() -> Path:
    return Path(database.DB_PATH).resolve().parent / "ebooks"


def stored_ebook(conn: sqlite3.Connection, book_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM stored_ebooks WHERE book_id = ?", (book_id,)).fetchone()


def ebook_path(ebook: sqlite3.Row) -> Path:
    return _content_path(ebook["book_id"], ebook["sha256"])


def _content_path(book_id: int, digest: str) -> Path:
    return storage_directory() / f"{book_id}-{digest}.epub"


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


def save_epub(
    conn: sqlite3.Connection,
    book_id: int,
    filename: str,
    source: BinaryIO,
    *,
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
            _validate_epub(temp_path)
        checksum = digest.hexdigest()
        path = _content_path(book_id, checksum)
        same_content = previous is not None and previous["sha256"] == checksum
        if not same_content or not path.is_file():
            temp_path.replace(path)
            published = path

        ebook_id = previous["id"] if same_content else uuid4().hex
        if previous is not None and not same_content:
            conn.execute("DELETE FROM koreader_deliveries WHERE ebook_id = ?", (previous["id"],))
        conn.execute(
            """INSERT INTO stored_ebooks (id, book_id, filename, size_bytes, sha256, source_mtime_ns)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(book_id) DO UPDATE SET id=excluded.id, filename=excluded.filename,
                   size_bytes=excluded.size_bytes, sha256=excluded.sha256,
                   source_mtime_ns=excluded.source_mtime_ns""",
            (ebook_id, book_id, filename, size, checksum, source_mtime_ns),
        )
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
