from __future__ import annotations

import logging
import sqlite3
from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.database import get_db
from app.models import (
    BookCreate, BookResponse, BookUpdate, BulkAddRequest, BulkAddResponse,
    BulkBookResult, StatusUpdate,
)
from app.reading_log import log_reading_progress
from app.services import obsidian
from app.services.list_names import get_or_create_list
from app.services.calibre_service import calibre_available, get_book_formats, remove_from_calibre, sync_metadata_to_calibre
from app.services.ebook_storage import StorageBackend, discard_file, ebook_path, storage_backend, stored_ebook
from app.services.integrations import integration_operation
from app.services.open_library import get_best_match

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/books", tags=["books"])


def _fetch_book(conn: sqlite3.Connection, book_id: int) -> dict:
    row = conn.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")
    book = dict(row)
    book["genres"] = [
        r["name"]
        for r in conn.execute(
            "SELECT g.name FROM genres g JOIN book_genres bg ON g.id = bg.genre_id WHERE bg.book_id = ?",
            (book_id,),
        ).fetchall()
    ]
    book["lists"] = [
        r["name"]
        for r in conn.execute(
            "SELECT l.name FROM lists l JOIN book_lists bl ON l.id = bl.list_id WHERE bl.book_id = ?",
            (book_id,),
        ).fetchall()
    ]
    backend = storage_backend(conn)
    available = backend == "builtin" or calibre_available()
    ebook = stored_ebook(conn, book_id) if backend == "builtin" else None
    _populate_ebook_details(book, backend, available, ebook)
    return book


def _populate_ebook_details(
    book: dict, backend: StorageBackend, available: bool, ebook: sqlite3.Row | None,
) -> None:
    book["ebook_storage"] = backend
    book["stored_ebook"] = {"id": ebook["id"], "filename": ebook["filename"], "size_bytes": ebook["size_bytes"]} if ebook else None
    book["ebook_library_available"] = available
    book["calibre_formats"] = []
    book["calibre_cover_url"] = None
    if backend == "calibre" and available and (calibre_id := book.get("calibre_id")):
        try:
            book["calibre_formats"] = get_book_formats(calibre_id)
            book["calibre_cover_url"] = f"/api/calibre/books/{calibre_id}/cover"
        except (OSError, sqlite3.Error):
            logger.debug("Could not load ebook details for book %s", book["id"], exc_info=True)


def _sync_genres(conn: sqlite3.Connection, book_id: int, genres: list[str]) -> None:
    conn.execute("DELETE FROM book_genres WHERE book_id = ?", (book_id,))
    for genre in genres:
        conn.execute("INSERT OR IGNORE INTO genres (name) VALUES (?)", (genre,))
        genre_id = conn.execute("SELECT id FROM genres WHERE name = ?", (genre,)).fetchone()["id"]
        conn.execute(
            "INSERT OR IGNORE INTO book_genres (book_id, genre_id) VALUES (?, ?)",
            (book_id, genre_id),
        )


def _auto_sync_calibre(conn: sqlite3.Connection, book: dict) -> None:
    """Sync metadata to Calibre if the book is linked."""
    if book["ebook_storage"] != "calibre" or not book.get("calibre_id"):
        return
    try:
        metadata = {
            "title": book.get("title"),
            "author": book.get("author"),
            "rating": book.get("rating"),
            "status": book.get("status"),
            "isbn": book.get("isbn"),
            "notes": book.get("notes"),
            "cover_url": book.get("cover_url"),
            "lists": book.get("lists", []),
        }
        sync_metadata_to_calibre(book["calibre_id"], metadata)
    except Exception:
        logger.warning("Failed to sync book %s to Calibre", book.get("id"), exc_info=True)


def _sync_lists(conn: sqlite3.Connection, book_id: int, lists: list[str]) -> None:
    conn.execute("DELETE FROM book_lists WHERE book_id = ?", (book_id,))
    for name in lists:
        list_id = get_or_create_list(conn, name)
        if list_id is None:
            continue
        conn.execute(
            "INSERT OR IGNORE INTO book_lists (book_id, list_id) VALUES (?, ?)",
            (book_id, list_id),
        )


@router.get("", response_model=dict)
@integration_operation
def list_books(
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    limit: Optional[int] = Query(None, ge=1, le=100),
    conn: sqlite3.Connection = Depends(get_db),
):
    query = "SELECT * FROM books WHERE 1=1"
    params: list = []
    if status:
        query += " AND status = ?"
        params.append(status)
    if search:
        query += " AND (title LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\')"
        term = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        params.extend([f"%{term}%", f"%{term}%"])
    query += " ORDER BY title COLLATE NOCASE"
    if limit is not None:
        query += " LIMIT ?"
        params.append(limit)
    rows = conn.execute(query, params).fetchall()
    books = []
    backend = storage_backend(conn)
    ebook_library_available = backend == "builtin" or calibre_available()
    ebooks = {}
    if backend == "builtin":
        ebooks = {row["book_id"]: row for row in conn.execute("SELECT * FROM stored_ebooks")}
    for row in rows:
        book = dict(row)
        bid = book["id"]
        book["genres"] = [
            r["name"]
            for r in conn.execute(
                "SELECT g.name FROM genres g JOIN book_genres bg ON g.id = bg.genre_id WHERE bg.book_id = ?",
                (bid,),
            ).fetchall()
        ]
        book["lists"] = [
            r["name"]
            for r in conn.execute(
                "SELECT l.name FROM lists l JOIN book_lists bl ON l.id = bl.list_id WHERE bl.book_id = ?",
                (bid,),
            ).fetchall()
        ]
        _populate_ebook_details(book, backend, ebook_library_available, ebooks.get(bid))
        books.append(book)
    return {"books": books, "total": len(books)}


@router.get("/genres", response_model=list[str])
def list_genres(conn: sqlite3.Connection = Depends(get_db)):
    return [row["name"] for row in conn.execute("SELECT name FROM genres ORDER BY name COLLATE NOCASE")]


@router.get("/{book_id}", response_model=BookResponse)
@integration_operation
def get_book(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    return _fetch_book(conn, book_id)


@router.post("", response_model=BookResponse, status_code=201)
def create_book(data: BookCreate, conn: sqlite3.Connection = Depends(get_db)):
    now = datetime.utcnow().isoformat()
    today = date.today().isoformat()
    cur = conn.execute(
        """INSERT INTO books
           (title, author, isbn, year_published, pages, status, rating, format,
            date_started, date_finished, notes, edition, goodreads_url, cover_url,
            current_page, progress, item_type, source_url, created_at, updated_at, sort_order)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, CASE WHEN ? = 'Up Next'
               THEN (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM books WHERE status = 'Up Next')
               ELSE 0 END)""",
        (
            data.title, data.author, data.isbn, data.year_published, data.pages,
            data.status, data.rating, data.format,
            data.date_started.isoformat() if data.date_started else (today if data.status == "Reading" else None),
            data.date_finished.isoformat() if data.date_finished else (today if data.status == "Finished" else None),
            data.notes, data.edition, data.goodreads_url, data.cover_url,
            data.current_page, data.progress, data.item_type, data.source_url,
            now, now, data.status,
        ),
    )
    book_id = cur.lastrowid
    _sync_genres(conn, book_id, data.genres)
    _sync_lists(conn, book_id, data.lists)
    conn.commit()
    return _fetch_book(conn, book_id)


@router.post("/bulk", response_model=BulkAddResponse)
async def bulk_add_books(data: BulkAddRequest, conn: sqlite3.Connection = Depends(get_db)):
    """Bulk add/update books with Open Library enrichment.

    For each book: searches Open Library for metadata, then either creates a new
    book or updates an existing one (matched by title, case-insensitive).
    Lists from the request are merged with any existing lists.
    """
    results: list[BulkBookResult] = []
    created = updated = failed = 0

    for item in data.books:
        try:
            # Enrich from Open Library
            enriched = False
            ol_data = None
            try:
                if item.item_type in (None, "Book"):
                    ol_data = await get_best_match(item.title, item.author)
                if ol_data:
                    enriched = True
            except Exception:
                logger.warning("Open Library lookup failed for '%s'", item.title, exc_info=True)

            # Check for existing book (case-insensitive title match)
            existing = conn.execute(
                "SELECT id FROM books WHERE LOWER(title) = LOWER(?)",
                (item.title,),
            ).fetchone()

            if existing:
                # Update existing book with enriched data (don't overwrite existing values with None)
                book_id = existing["id"]
                current = dict(conn.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone())
                now = datetime.utcnow().isoformat()

                updates = {}
                if ol_data:
                    if not current.get("author") and ol_data.get("author"):
                        updates["author"] = ol_data["author"]
                    if not current.get("isbn") and ol_data.get("isbn"):
                        updates["isbn"] = ol_data["isbn"]
                    if not current.get("year_published") and ol_data.get("year"):
                        updates["year_published"] = ol_data["year"]
                    if not current.get("pages") and ol_data.get("pages"):
                        updates["pages"] = ol_data["pages"]
                    if not current.get("cover_url") and ol_data.get("cover_url"):
                        updates["cover_url"] = ol_data["cover_url"]

                if item.status and not current.get("status"):
                    updates["status"] = item.status
                if item.item_type and not current.get("item_type"):
                    updates["item_type"] = item.item_type
                if item.source_url and not current.get("source_url"):
                    updates["source_url"] = item.source_url

                if updates:
                    set_clause = ", ".join(f"{k} = ?" for k in updates)
                    set_clause += ", updated_at = ?"
                    values = list(updates.values()) + [now, book_id]
                    conn.execute(f"UPDATE books SET {set_clause} WHERE id = ?", values)

                # Merge genres from Open Library
                if ol_data and ol_data.get("genres"):
                    existing_genres = [
                        r["name"] for r in conn.execute(
                            "SELECT g.name FROM genres g JOIN book_genres bg ON g.id = bg.genre_id WHERE bg.book_id = ?",
                            (book_id,),
                        ).fetchall()
                    ]
                    merged_genres = list(dict.fromkeys(existing_genres + ol_data["genres"]))
                    _sync_genres(conn, book_id, merged_genres)

                # Merge lists
                if item.lists:
                    existing_lists = [
                        r["name"] for r in conn.execute(
                            "SELECT l.name FROM lists l JOIN book_lists bl ON l.id = bl.list_id WHERE bl.book_id = ?",
                            (book_id,),
                        ).fetchall()
                    ]
                    merged_lists = list(dict.fromkeys(existing_lists + item.lists))
                    _sync_lists(conn, book_id, merged_lists)

                conn.commit()
                if obsidian.BOOK_METADATA_FIELDS.intersection(updates):
                    obsidian.queue_after_commit(conn)
                results.append(BulkBookResult(
                    title=item.title, action="updated", book_id=book_id, enriched=enriched,
                ))
                updated += 1
            else:
                # Create new book
                title = ol_data["title"] if ol_data else item.title
                author = ol_data.get("author") if ol_data else item.author
                if not author:
                    author = item.author

                book = create_book(BookCreate(
                    title=title,
                    author=author,
                    isbn=ol_data.get("isbn") if ol_data else None,
                    year_published=ol_data.get("year") if ol_data else None,
                    pages=ol_data.get("pages") if ol_data else None,
                    status=item.status or "TBR",
                    cover_url=ol_data.get("cover_url") if ol_data else None,
                    genres=(ol_data.get("genres") or []) if ol_data else [],
                    lists=item.lists,
                    item_type=item.item_type,
                    source_url=item.source_url,
                ), conn)
                book_id = book["id"]
                results.append(BulkBookResult(
                    title=title, action="created", book_id=book_id, enriched=enriched,
                ))
                created += 1

        except Exception as e:
            conn.rollback()
            logger.error("Bulk add failed for '%s': %s", item.title, e, exc_info=True)
            results.append(BulkBookResult(
                title=item.title, action="failed", error=str(e),
            ))
            failed += 1

    return BulkAddResponse(results=results, created=created, updated=updated, failed=failed)


@router.patch("/reorder", status_code=200)
def reorder_books(data: dict, conn: sqlite3.Connection = Depends(get_db)):
    """Update sort_order for a list of book IDs."""
    book_ids: list[int] = data.get("book_ids", [])
    now = datetime.utcnow().isoformat()
    for i, book_id in enumerate(book_ids):
        conn.execute(
            "UPDATE books SET sort_order = ?, updated_at = ? WHERE id = ? AND status = 'Up Next'",
            (i, now, book_id),
        )
    conn.commit()
    return {"status": "ok"}


@router.patch("/{book_id}", response_model=BookResponse)
@integration_operation
def update_book(book_id: int, data: BookUpdate, conn: sqlite3.Connection = Depends(get_db)):
    existing = _fetch_book(conn, book_id)
    updates = data.model_dump(exclude_unset=True)
    if not updates:
        return existing

    now = datetime.utcnow().isoformat()
    if updates.get("status") == "Finished" and "date_finished" not in updates and (
        existing["status"] != "Finished" or not existing["date_finished"]
    ):
        updates["date_finished"] = date.today()
    if updates.get("status") == "Reading" and "date_started" not in updates and not existing["date_started"]:
        updates["date_started"] = date.today()
    if updates.get("status") == "Up Next" and existing["status"] != "Up Next":
        updates["sort_order"] = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM books WHERE status = 'Up Next'"
        ).fetchone()[0]
    genres = updates.pop("genres", None)
    lists = updates.pop("lists", None)

    if updates:
        # Log reading progress before updating the book
        if "current_page" in updates and updates["current_page"] is not None:
            log_reading_progress(conn, book_id, updates["current_page"], source="manual")

        # Convert date objects to strings
        for key in ("date_started", "date_finished"):
            if key in updates and updates[key] is not None:
                updates[key] = updates[key].isoformat()

        set_clause = ", ".join(f"{k} = ?" for k in updates)
        set_clause += ", updated_at = ?"
        values = list(updates.values()) + [now, book_id]
        conn.execute(f"UPDATE books SET {set_clause} WHERE id = ?", values)

    if genres is not None:
        _sync_genres(conn, book_id, genres)
    if lists is not None:
        _sync_lists(conn, book_id, lists)

    conn.commit()
    if any(field in updates and updates[field] != existing[field] for field in obsidian.BOOK_METADATA_FIELDS):
        obsidian.queue_after_commit(conn)
    result = _fetch_book(conn, book_id)
    _auto_sync_calibre(conn, result)
    return result


@router.patch("/{book_id}/status", response_model=BookResponse)
def update_status(book_id: int, data: StatusUpdate, conn: sqlite3.Connection = Depends(get_db)):
    return update_book(book_id, BookUpdate(status=data.status), conn)


@router.delete("/{book_id}", status_code=204)
@integration_operation
def delete_book(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    book = _fetch_book(conn, book_id)  # 404 if not found
    ebook = stored_ebook(conn, book_id)
    conn.execute("DELETE FROM books WHERE id = ?", (book_id,))
    conn.commit()
    obsidian.queue_after_commit(conn)
    if ebook:
        discard_file(ebook_path(ebook))
    if book["ebook_storage"] == "calibre" and book.get("calibre_id"):
        try:
            remove_from_calibre(book["calibre_id"])
        except Exception:
            logger.warning("Failed to remove book %s from Calibre", book.get("id"), exc_info=True)
