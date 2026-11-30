from __future__ import annotations

import logging
import shutil
import sqlite3
from pathlib import Path
from typing import BinaryIO
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse

from app.database import get_db
from app.routers.integrations import require_same_origin
from app.services.calibre_service import calibre_available, get_book_file_path, list_book_files
from app.services.ebook_storage import (
    CHUNK_SIZE, StorageBackend, change_storage, discard_file, ebook_path, save_epub,
    storage_backend, storage_directory, stored_ebook,
)
from app.services.integrations import integration_operation

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/books", tags=["ebook files"])
settings_router = APIRouter(
    prefix="/api/integrations/ebook-library", tags=["ebook storage"],
    dependencies=[Depends(require_same_origin)],
)


class StorageUpdate(BaseModel):
    backend: StorageBackend
    allow_unavailable: bool = False


def _require_builtin(conn: sqlite3.Connection) -> None:
    if storage_backend(conn) != "builtin":
        raise HTTPException(409, "Switch to Reading Tracker storage to use this file.")


@router.get("/{book_id}/ebook")
@integration_operation
def download_ebook(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    _require_builtin(conn)
    ebook = stored_ebook(conn, book_id)
    if ebook is None:
        raise HTTPException(404, "No EPUB is stored for this book.")
    try:
        file = ebook_path(ebook).open("rb")
    except OSError as exc:
        raise HTTPException(404, "The stored EPUB is unavailable.") from exc
    return stream_ebook(file, ebook)


def stream_ebook(file: BinaryIO, ebook: sqlite3.Row) -> StreamingResponse:
    return StreamingResponse(
        iter(lambda: file.read(CHUNK_SIZE), b""),
        media_type="application/epub+zip",
        headers={
            "Content-Length": str(ebook["size_bytes"]),
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(ebook['filename'], safe='')}",
        },
        background=BackgroundTask(file.close),
    )


@router.delete("/{book_id}/ebook", status_code=204)
@integration_operation
def delete_ebook(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    _require_builtin(conn)
    if not conn.execute("SELECT 1 FROM books WHERE id = ?", (book_id,)).fetchone():
        raise HTTPException(404, "Book not found.")
    if ebook := stored_ebook(conn, book_id):
        conn.execute("DELETE FROM stored_ebooks WHERE book_id = ?", (book_id,))
        conn.commit()
        discard_file(ebook_path(ebook))


def _storage_settings(conn: sqlite3.Connection) -> dict:
    return {
        "backend": storage_backend(conn),
        "calibre_available": calibre_available(),
        "has_stored_ebooks": conn.execute("SELECT 1 FROM stored_ebooks LIMIT 1").fetchone() is not None,
    }


@settings_router.get("/storage")
@integration_operation
def get_storage_settings(conn: sqlite3.Connection = Depends(get_db)):
    return _storage_settings(conn)


def _file_stat(path: Path | None):
    if path is not None:
        try:
            if path.is_file():
                return path.stat()
        except OSError:
            pass
    return None


def _imported(ebook, source_stat) -> bool:
    if ebook is None or (file_stat := _file_stat(ebook_path(ebook))) is None:
        return False
    return file_stat.st_size == ebook["size_bytes"] and (
        source_stat is None or (
            ebook["source_mtime_ns"] == source_stat.st_mtime_ns
            and ebook["size_bytes"] == source_stat.st_size
        )
    )


def _import_preview(conn: sqlite3.Connection) -> dict:
    files: dict[int, list[Path]] = {}
    try:
        for calibre_id, _, path in list_book_files():
            files.setdefault(calibre_id, []).append(path)
    except (OSError, sqlite3.Error):
        logger.warning("Could not read the Calibre library for ebook import", exc_info=True)

    imported = {ebook["book_id"]: ebook for ebook in conn.execute("SELECT * FROM stored_ebooks")}
    entries = []
    bytes_to_copy = 0
    for book in conn.execute("SELECT id, title, calibre_id FROM books WHERE calibre_id IS NOT NULL ORDER BY title, id"):
        paths = files.get(book["calibre_id"], [])
        epub = next((path for path in paths if path.suffix.lower() == ".epub"), None)
        source_stat = _file_stat(epub)
        already_copied = _imported(imported.get(book["id"]), source_stat)
        if already_copied:
            status = "copied"
        elif source_stat:
            status = "ready"
            bytes_to_copy += source_stat.st_size
        else:
            status = "missing"
        entries.append({
            "book_id": book["id"],
            "title": book["title"],
            "status": status,
            "unsupported_formats": sorted({p.suffix[1:].upper() for p in paths if p.suffix.lower() != ".epub"}),
        })

    return {
        "books": entries,
        "bytes_to_copy": bytes_to_copy,
        "bytes_available": shutil.disk_usage(storage_directory().parent).free,
    }


def _require_calibre_backend(conn: sqlite3.Connection) -> None:
    if storage_backend(conn) != "calibre":
        raise HTTPException(409, "Calibre is no longer the active storage backend.")


@settings_router.get("/import-preview")
@integration_operation
def preview_import(conn: sqlite3.Connection = Depends(get_db)):
    _require_calibre_backend(conn)
    return _import_preview(conn)


@settings_router.post("/import/{book_id}")
@integration_operation
def import_ebook(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    _require_calibre_backend(conn)
    book = conn.execute("SELECT calibre_id FROM books WHERE id = ?", (book_id,)).fetchone()
    if not book or book["calibre_id"] is None:
        raise HTTPException(404, "Book has no Calibre link.")
    path = get_book_file_path(book["calibre_id"], "EPUB")
    stat = _file_stat(path)
    if _imported(stored_ebook(conn, book_id), stat):
        return {"status": "copied"}
    if path is None or stat is None:
        raise HTTPException(409, "The Calibre EPUB is unavailable.")
    try:
        with path.open("rb") as file:
            save_epub(conn, book_id, path.name, file, source_mtime_ns=stat.st_mtime_ns)
    except OSError as exc:
        logger.warning("Could not copy the Calibre EPUB for book %s", book_id, exc_info=True)
        raise HTTPException(409, "Could not copy this EPUB. Check the source and available storage, then retry.") from exc
    return {"status": "copied"}


@settings_router.put("/storage")
@integration_operation
def set_storage(data: StorageUpdate, conn: sqlite3.Connection = Depends(get_db)):
    current = storage_backend(conn)
    if data.backend == current:
        return _storage_settings(conn)
    if data.backend == "calibre":
        if not calibre_available():
            raise HTTPException(409, "Connect a Calibre library first.")
        if conn.execute("SELECT 1 FROM stored_ebooks LIMIT 1").fetchone():
            raise HTTPException(409, "This library already contains files in Reading Tracker storage.")
    else:
        preview = _import_preview(conn)
        if any(book["status"] == "ready" for book in preview["books"]):
            raise HTTPException(409, "Import the remaining EPUBs before switching storage.")
        unavailable = any(book["status"] == "missing" or book["unsupported_formats"] for book in preview["books"])
        if unavailable and not data.allow_unavailable:
            raise HTTPException(409, "Confirm that the unavailable formats will stay in Calibre before switching.")
    change_storage(conn, data.backend)
    return _storage_settings(conn)
