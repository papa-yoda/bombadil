from __future__ import annotations

import sqlite3
from pathlib import Path
from io import BytesIO
from typing import BinaryIO
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse

from app.database import get_db
from app.services.ebook_storage import (
    CHUNK_SIZE, DELIVERY_FORMATS, EBOOK_MEDIA_TYPES, discard_file, ebook_path, save_ebook,
    stored_ebook,
)
from app.services.integrations import integration_operation

router = APIRouter(prefix="/api/books", tags=["ebook files"])


@router.post("/{book_id}/upload")
@integration_operation
def upload_ebook(book_id: int, file: UploadFile, conn: sqlite3.Connection = Depends(get_db)):
    from app.routers.books import _fetch_book

    conn.execute("BEGIN IMMEDIATE")
    if not conn.execute("SELECT 1 FROM books WHERE id=?", (book_id,)).fetchone():
        raise HTTPException(404, "Book not found.")
    filename = Path((file.filename or "").replace("\\", "/")).name
    fmt = Path(filename).suffix.lower()[1:]
    if fmt not in EBOOK_MEDIA_TYPES:
        raise HTTPException(400, "Unsupported ebook format.")
    existing = {row["fmt"].lower() for row in conn.execute("SELECT fmt FROM ebook_formats WHERE book_id = ?", (book_id,))}
    if ebook := stored_ebook(conn, book_id):
        existing.add(ebook["fmt"])
    if existing - {fmt}:
        raise HTTPException(409, "Remove the other attached files before uploading this file.")
    if fmt in DELIVERY_FORMATS:
        try:
            save_ebook(conn, book_id, filename, file.file, fmt=fmt)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
    else:
        conn.execute("INSERT OR REPLACE INTO ebook_formats VALUES (?,?,?,?)",
                     (book_id, fmt, filename, file.file.read()))
        conn.commit()
    return _fetch_book(conn, book_id)


@router.get("/{book_id}/ebook")
@integration_operation
def download_ebook(book_id: int, fmt: str = "epub", conn: sqlite3.Connection = Depends(get_db)):
    fmt = fmt.lower()
    ebook = stored_ebook(conn, book_id)
    if ebook is None or ebook["fmt"] != fmt:
        row = conn.execute("SELECT filename,content,length(content) AS size_bytes FROM ebook_formats WHERE book_id=? AND fmt=?", (book_id, fmt)).fetchone()
        if row is None:
            raise HTTPException(404, "File unavailable.")
        return stream_ebook(BytesIO(row["content"]), row, EBOOK_MEDIA_TYPES.get(fmt, "application/octet-stream"))
    try:
        file = ebook_path(ebook).open("rb")
    except OSError as exc:
        raise HTTPException(404, "The stored file is unavailable.") from exc
    return stream_ebook(file, ebook, EBOOK_MEDIA_TYPES[fmt])


def stream_ebook(file: BinaryIO, ebook: sqlite3.Row, media_type: str = "application/epub+zip") -> StreamingResponse:
    return StreamingResponse(
        iter(lambda: file.read(CHUNK_SIZE), b""),
        media_type=media_type,
        headers={
            "Content-Length": str(ebook["size_bytes"]),
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(ebook['filename'], safe='')}",
        },
        background=BackgroundTask(file.close),
    )


@router.delete("/{book_id}/ebook", status_code=204)
@integration_operation
def delete_ebook(book_id: int, fmt: str = "epub", conn: sqlite3.Connection = Depends(get_db)):
    fmt = fmt.lower()
    ebook = stored_ebook(conn, book_id)
    if ebook is None or ebook["fmt"] != fmt:
        conn.execute("DELETE FROM ebook_formats WHERE book_id=? AND fmt=?", (book_id, fmt))
        conn.commit()
        return
    conn.execute("DELETE FROM stored_ebooks WHERE book_id = ?", (book_id,))
    conn.commit()
    discard_file(ebook_path(ebook))
