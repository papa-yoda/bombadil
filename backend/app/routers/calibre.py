from __future__ import annotations

import shutil
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse

from app.database import get_db
from app.services.calibre_service import (
    add_book_to_calibre,
    calibre_available,
    get_book_file_path,
    get_book_formats,
    get_cover_path,
    get_calibre_book,
    remove_format_from_calibre,
    search_calibre_books,
    sync_metadata_to_calibre,
)
from app.services.ebook_storage import save_epub, storage_backend
from app.services.integrations import integration_operation

router = APIRouter(tags=["calibre"])

def _require_library() -> None:
    if not calibre_available():
        raise HTTPException(409, "The Ebook library integration is disabled or unavailable.")


ALLOWED_EXTENSIONS = {".epub", ".pdf", ".mobi", ".azw3", ".cbz", ".cbr", ".fb2"}


@router.get("/api/calibre/books")
@integration_operation
def list_calibre_books(q: str = Query("", min_length=1)):
    return search_calibre_books(q)


@router.get("/api/calibre/books/{calibre_id}")
@integration_operation
def get_calibre_book_detail(calibre_id: int):
    book = get_calibre_book(calibre_id)
    if not book:
        raise HTTPException(status_code=404, detail="Calibre book not found")
    book["formats"] = get_book_formats(calibre_id)
    return book


@router.get("/api/calibre/books/{calibre_id}/cover")
@integration_operation
def get_calibre_cover(calibre_id: int):
    path = get_cover_path(calibre_id)
    if not path:
        raise HTTPException(status_code=404, detail="Cover not found")
    return FileResponse(path, media_type="image/jpeg")


@router.get("/api/calibre/books/{calibre_id}/download/{fmt}")
@integration_operation
def download_calibre_book(calibre_id: int, fmt: str):
    path = get_book_file_path(calibre_id, fmt)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail=f"Format {fmt} not found")
    media_types = {
        "epub": "application/epub+zip",
        "pdf": "application/pdf",
        "mobi": "application/x-mobipocket-ebook",
    }
    return FileResponse(
        path,
        media_type=media_types.get(fmt.lower(), "application/octet-stream"),
        filename=path.name,
    )


@router.post("/api/books/{book_id}/upload")
@integration_operation
def upload_ebook(book_id: int, file: UploadFile, conn: sqlite3.Connection = Depends(get_db)):
    # Validate book exists
    row = conn.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")
    book = dict(row)

    # Validate file extension
    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided")
    ext = "." + file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if storage_backend(conn) == "builtin":
        if ext != ".epub":
            raise HTTPException(400, "Reading Tracker storage currently supports EPUB files.")
        try:
            save_epub(conn, book_id, file.filename, file.file)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(507, "Could not store the EPUB. Check available disk space and access.") from exc

        from app.routers.books import _fetch_book
        return _fetch_book(conn, book_id)

    _require_library()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported format. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    # Save to temp file and add to Calibre
    import tempfile
    from pathlib import Path

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        shutil.copyfileobj(file.file, tmp)
        tmp_path = Path(tmp.name)

    try:
        # Build metadata from reading tracker book
        metadata = {
            "title": book["title"],
            "author": book.get("author"),
            "rating": book.get("rating"),
            "status": book.get("status"),
            "isbn": book.get("isbn"),
            "notes": book.get("notes"),
            "cover_url": book.get("cover_url"),
        }

        # Get lists for this book
        lists = [
            r["name"]
            for r in conn.execute(
                "SELECT l.name FROM lists l JOIN book_lists bl ON l.id = bl.list_id WHERE bl.book_id = ?",
                (book_id,),
            ).fetchall()
        ]
        metadata["lists"] = lists

        calibre_id = add_book_to_calibre(tmp_path, metadata)

        # Update reading tracker book with calibre_id
        from datetime import datetime

        now = datetime.utcnow().isoformat()
        conn.execute(
            "UPDATE books SET calibre_id = ?, updated_at = ? WHERE id = ?",
            (calibre_id, now, book_id),
        )
        conn.commit()

        # Return updated book
        from app.routers.books import _fetch_book

        return _fetch_book(conn, book_id)
    finally:
        tmp_path.unlink(missing_ok=True)


@router.delete("/api/calibre/books/{calibre_id}/formats/{fmt}")
@integration_operation
def delete_calibre_format(calibre_id: int, fmt: str):
    _require_library()
    remove_format_from_calibre(calibre_id, fmt)
    return {"formats": get_book_formats(calibre_id)}


@router.post("/api/books/{book_id}/calibre/sync")
@integration_operation
def sync_book_to_calibre(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    _require_library()
    row = conn.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")
    book = dict(row)

    if not book.get("calibre_id"):
        raise HTTPException(status_code=400, detail="Book is not linked to Calibre")

    # Get lists
    lists = [
        r["name"]
        for r in conn.execute(
            "SELECT l.name FROM lists l JOIN book_lists bl ON l.id = bl.list_id WHERE bl.book_id = ?",
            (book_id,),
        ).fetchall()
    ]

    metadata = {
        "title": book["title"],
        "author": book.get("author"),
        "rating": book.get("rating"),
        "status": book.get("status"),
        "isbn": book.get("isbn"),
        "notes": book.get("notes"),
        "cover_url": book.get("cover_url"),
        "lists": lists,
    }

    sync_metadata_to_calibre(book["calibre_id"], metadata)
    return {"status": "synced"}
