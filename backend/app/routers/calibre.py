from __future__ import annotations

from typing import Literal
from pydantic import BaseModel
from pathlib import Path
from app.services import calibre_sync as sync
from app.routers.integrations import require_same_origin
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
def list_calibre_books(q: str = Query("")):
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
    filename = Path((file.filename or "").replace("\\", "/")).name
    fmt = Path(filename).suffix.lower()[1:]
    if fmt not in sync.FORMATS:
        raise HTTPException(400, "Unsupported ebook format.")
    try:
        conn.execute("BEGIN IMMEDIATE")
        sync.save(conn, book_id, fmt, filename, file.file)
        if folder := sync.library(conn):
            conn.execute("INSERT OR REPLACE INTO calibre_uploads(book_id,fmt,library,filename,state,token) VALUES (?,?,?,?,'pending',lower(hex(randomblob(16))))", (book_id,fmt,folder,filename))
        conn.commit()
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    from app.routers.books import _fetch_book
    return _fetch_book(conn, book_id)


@router.get("/api/integrations/ebook-library/status")
def status(conn: sqlite3.Connection = Depends(get_db)):
    folder = sync.library(conn)
    monitor = conn.execute("SELECT enabled,checked FROM calibre_monitor WHERE library=?", (folder,)).fetchone()
    return {"connected": bool(folder), "enabled": bool(monitor and monitor[0]), "checked": monitor[1] if monitor else None,
            "uploads": [dict(r) for r in conn.execute("SELECT book_id,fmt,filename,state,detail FROM calibre_uploads WHERE library=?", (folder,))],
            "imports": [dict(r) for r in conn.execute("SELECT e.remote_id,e.state,e.detail,(SELECT group_concat(f.filename,', ') FROM calibre_import_formats f WHERE f.library=e.library AND f.remote_id=e.remote_id) AS filenames FROM calibre_entries e WHERE library=? AND state<>'baseline'", (folder,))]}


@router.put("/api/integrations/ebook-library/monitor", dependencies=[Depends(require_same_origin)])
@integration_operation
def monitor(enabled: bool, conn: sqlite3.Connection = Depends(get_db)):
    folder = sync.library(conn)
    if not folder or (enabled and not calibre_available()):
        raise HTTPException(409, "Connect the Calibre library first.")
    sync.monitor(conn, folder, enabled)
    return status(conn)


@router.get("/api/integrations/ebook-library/import-candidates", dependencies=[Depends(require_same_origin)])
@integration_operation
def import_candidates(conn: sqlite3.Connection = Depends(get_db)):
    _require_library()
    existing = {r[0] for r in conn.execute(
        """SELECT remote_id FROM calibre_entries
           WHERE library=? AND state IN ('copied','manual','legacy','review')""",
        (sync.library(conn),),
    )}
    return [{"id": book["id"], "title": book["title"], "author": book["author"]}
            for book in search_calibre_books("") if book["id"] not in existing]


@router.post("/api/integrations/ebook-library/import", dependencies=[Depends(require_same_origin)])
@integration_operation
def queue_import(ids: list[int] | None = None, conn: sqlite3.Connection = Depends(get_db)):
    _require_library()
    folder = sync.library(conn)
    result = conn.executemany("""INSERT INTO calibre_entries(library,remote_id,state) VALUES (?,?,'manual')
                        ON CONFLICT(library,remote_id) DO UPDATE SET state='manual' WHERE state IN ('baseline','auto','skipped')""",
                     ((folder, i) for i in (sync.catalog() if ids is None else dict.fromkeys(ids))))
    conn.commit()
    return {"queued": result.rowcount}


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

@router.post("/api/integrations/ebook-library/review", dependencies=[Depends(require_same_origin)])
@integration_operation
def resolve_review(remote_id: int, book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    if not conn.execute("SELECT 1 FROM books WHERE id=?", (book_id,)).fetchone():
        raise HTTPException(404, "Book not found.")
    updated = conn.execute("""UPDATE calibre_entries SET state='manual',book_id=?
                              WHERE library=? AND remote_id=? AND state='review'""",
                           (book_id,sync.library(conn),remote_id))
    if not updated.rowcount:
        raise HTTPException(409, "This entry is no longer awaiting review.")
    conn.commit()
    return status(conn)

class RetryUpload(BaseModel):
    kind: Literal["upload"]
    book_id: int
    fmt: str


class RetryImport(BaseModel):
    kind: Literal["import"]
    remote_id: int


class RetryAll(BaseModel):
    kind: Literal["all"]


@router.post("/api/integrations/ebook-library/retry", dependencies=[Depends(require_same_origin)])
@integration_operation
def retry_issues(target: RetryUpload | RetryImport | RetryAll, conn: sqlite3.Connection = Depends(get_db)):
    folder = sync.library(conn)
    if not folder:
        raise HTTPException(409, "Enable the Calibre integration to retry.")
    count = 0
    if isinstance(target, (RetryUpload, RetryAll)):
        sql = """UPDATE calibre_uploads SET state='pending', attempts=0, due=0, detail=NULL
                 WHERE library=? AND (state='failed' OR (state='pending' AND detail IS NOT NULL))"""
        params = [folder]
        if isinstance(target, RetryUpload):
            sql += " AND book_id=? AND fmt=?"
            params.extend([target.book_id, target.fmt])
        count += conn.execute(sql, params).rowcount
    if isinstance(target, (RetryImport, RetryAll)):
        sql = """UPDATE calibre_entries SET detail=NULL, state=CASE WHEN state='review' THEN 'manual' ELSE state END
                 WHERE library=? AND (state='review' OR (state IN ('auto','manual','legacy') AND detail IS NOT NULL))"""
        params = [folder]
        if isinstance(target, RetryImport):
            sql += " AND remote_id=?"
            params.append(target.remote_id)
        count += conn.execute(sql, params).rowcount
    conn.commit()
    return {"queued": count, "status": status(conn)}
