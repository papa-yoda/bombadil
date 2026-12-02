from __future__ import annotations

import sqlite3
import time
import unicodedata
from datetime import date, datetime

from fastapi import APIRouter, Depends, Header, HTTPException

from app.database import get_db
from app.models import KoSyncAddItem, KoSyncDocumentInfo, KoSyncInboxDismissal, KoSyncProgressResponse, KoSyncProgressUpdate, KoSyncUserCreate
from app.reading_log import log_reading_progress
from app.services import obsidian
from app.services.integrations import integration_operation
from app.services.koreader import settings
from app.services.koreader_documents import match_documents

router = APIRouter(prefix="/api/kosync", tags=["kosync"])

def _auth_user(
    conn: sqlite3.Connection,
    x_auth_user: str | None,
    x_auth_key: str | None,
) -> str:
    if not settings(conn).progress_sync:
        raise HTTPException(503, "KOReader progress sync is disabled.")
    if not x_auth_user or not x_auth_key:
        raise HTTPException(status_code=401, detail="Unauthorized")
    row = conn.execute(
        "SELECT password FROM kosync_users WHERE username = ?",
        (x_auth_user,),
    ).fetchone()
    if not row or row["password"] != x_auth_key:
        raise HTTPException(status_code=401, detail="Unauthorized")
    return x_auth_user


# --- KOSync protocol endpoints ---


@router.get("/healthcheck")
def healthcheck():
    return {"state": "OK"}


@router.post("/users/create", status_code=201)
def create_user(data: KoSyncUserCreate, conn: sqlite3.Connection = Depends(get_db)):
    if not settings(conn).progress_sync:
        raise HTTPException(503, "KOReader progress sync is disabled.")
    existing = conn.execute(
        "SELECT username FROM kosync_users WHERE username = ?",
        (data.username,),
    ).fetchone()
    if existing:
        raise HTTPException(status_code=402, detail="Username is already registered.")
    conn.execute(
        "INSERT INTO kosync_users (username, password) VALUES (?, ?)",
        (data.username, data.password),
    )
    conn.commit()
    return {"username": data.username}


@router.get("/users/auth")
def auth_user(
    conn: sqlite3.Connection = Depends(get_db),
    x_auth_user: str | None = Header(None),
    x_auth_key: str | None = Header(None),
):
    _auth_user(conn, x_auth_user, x_auth_key)
    return {"authorized": "OK"}


@router.put("/syncs/progress", status_code=200)
@integration_operation
def update_progress(
    data: KoSyncProgressUpdate,
    conn: sqlite3.Connection = Depends(get_db),
    x_auth_user: str | None = Header(None),
    x_auth_key: str | None = Header(None),
):
    username = _auth_user(conn, x_auth_user, x_auth_key)
    automation = settings(conn).automation
    now = datetime.utcnow().isoformat()
    ts = int(time.time())

    existing = conn.execute(
        "SELECT book_id, manually_unlinked FROM kosync_documents WHERE document = ?",
        (data.document,),
    ).fetchone()
    match = None
    if automation.auto_link and (existing is None or (existing["book_id"] is None and not existing["manually_unlinked"])):
        match = match_documents(conn, {data.document}).get(data.document)

    book_id, title, filename = match or (None, None, None)
    reported_title = None
    reported_filename = None
    if data.metadata:
        reported_title = (data.metadata.title or "").strip() or None
        reported_filename = (data.metadata.filename or "").strip() or None

    conn.execute("BEGIN IMMEDIATE")
    prior = conn.execute(
        """SELECT activity_started, activity_high, activity_owner
           FROM kosync_documents WHERE document = ?""",
        (data.document,),
    ).fetchone()
    started, high = (
        (prior["activity_started"], prior["activity_high"])
        if prior and prior["activity_owner"] == username else (None, None)
    )
    advancing = started is not None and high is not None and data.percentage > high
    if started is None and 0 < data.percentage < 1:
        started, high = ts, data.percentage
        advancing = automation.activity_window_minutes == 0
    elif advancing:
        high = data.percentage
    confirmed = started is not None and ts - started >= automation.activity_window_minutes * 60

    row = conn.execute(
        """INSERT INTO kosync_documents
           (document, book_id, title, filename, progress, percentage, device, device_id, timestamp, updated_at,
            activity_started, activity_high, activity_confirmed, activity_owner)
           VALUES (?, (SELECT id FROM books WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(document) DO UPDATE SET
               book_id = CASE WHEN kosync_documents.inbox_dismissal = 'manual'
                                   OR kosync_documents.manually_unlinked
                              THEN kosync_documents.book_id
                              ELSE COALESCE(kosync_documents.book_id, excluded.book_id) END,
               title = COALESCE(?, kosync_documents.title, excluded.title),
               filename = COALESCE(?, kosync_documents.filename, excluded.filename),
               progress = excluded.progress, percentage = excluded.percentage,
               device = excluded.device, device_id = excluded.device_id,
               timestamp = excluded.timestamp, updated_at = excluded.updated_at,
               activity_started = excluded.activity_started, activity_high = excluded.activity_high,
               activity_confirmed = excluded.activity_confirmed, activity_owner = excluded.activity_owner,
               inbox_dismissal = CASE
                   WHEN kosync_documents.inbox_dismissal = 'manual' THEN 'manual'
                   WHEN kosync_documents.book_id IS NULL AND excluded.book_id IS NOT NULL
                        AND NOT kosync_documents.manually_unlinked THEN NULL
                   WHEN kosync_documents.inbox_dismissal = 'legacy'
                        AND (excluded.title IS NOT NULL OR excluded.filename IS NOT NULL) THEN NULL
                   ELSE kosync_documents.inbox_dismissal END
           RETURNING book_id""",
        (data.document, book_id, reported_title or title, reported_filename or filename,
         data.progress, data.percentage, data.device, data.device_id, ts, now,
         started, high, confirmed, username, reported_title, reported_filename),
    ).fetchone()

    book_id = row["book_id"]
    activity_status_changed = False
    if book_id is not None:
        _update_book_progress(conn, book_id, data.percentage, now)
        if advancing and confirmed:
            activity_status_changed = _apply_activity_status(
                conn, book_id, data.percentage, now, auto_start=automation.auto_start, auto_finish=automation.auto_finish,
            )

    conn.commit()
    if activity_status_changed:
        obsidian.queue_after_commit(conn)
    return {"document": data.document, "timestamp": ts}


@router.get("/syncs/progress/{document}")
def get_progress(
    document: str,
    conn: sqlite3.Connection = Depends(get_db),
    x_auth_user: str | None = Header(None),
    x_auth_key: str | None = Header(None),
):
    _auth_user(conn, x_auth_user, x_auth_key)

    row = conn.execute(
        """SELECT document, progress, percentage, device, device_id, timestamp
           FROM kosync_documents WHERE document = ? AND timestamp IS NOT NULL""",
        (document,),
    ).fetchone()
    if not row:
        # KOSync protocol: return empty object with 200 if no progress
        return {}
    return KoSyncProgressResponse(**dict(row))


# --- Management endpoints (for frontend) ---


@router.get("/documents/unlinked", response_model=list[KoSyncDocumentInfo])
def list_unlinked_documents(conn: sqlite3.Connection = Depends(get_db)):
    automation = settings(conn).automation
    return _unlinked_documents(conn, dismissed=False, threshold=automation.completion_threshold) if automation.show_untracked else []


def _unlinked_documents(conn: sqlite3.Connection, *, dismissed: bool, threshold: float) -> list[KoSyncDocumentInfo]:
    rows = conn.execute(
        """SELECT d.document, d.book_id, d.title, d.filename, d.progress, d.percentage, d.device,
                  CASE WHEN d.timestamp IS NOT NULL THEN d.updated_at END AS updated_at,
                  COALESCE(d.percentage >= ?, 0) AS meets_completion_threshold
           FROM kosync_documents d
           WHERE d.book_id IS NULL AND (d.inbox_dismissal IS NOT NULL) = ?
             AND (d.timestamp IS NOT NULL OR d.title IS NOT NULL OR d.filename IS NOT NULL OR d.manually_unlinked)
           ORDER BY d.updated_at DESC""",
        (threshold, dismissed),
    ).fetchall()
    matches = match_documents(
        conn, {row["document"] for row in rows if not row["title"] and not row["filename"]}
    )
    documents = []
    for row in rows:
        info = KoSyncDocumentInfo(**dict(row))
        if match := matches.get(info.document):
            info.title, info.filename = match.title, match.filename
        documents.append(info)
    return documents


@router.get("/documents/inbox", response_model=list[KoSyncDocumentInfo])
def sync_inbox(conn: sqlite3.Connection = Depends(get_db), dismissed: bool = False):
    automation = settings(conn).automation
    completion = conn.execute(
        """SELECT d.*, b.title AS book_title, b.status AS book_status, 1 AS meets_completion_threshold
           FROM kosync_documents d JOIN books b ON b.id = d.book_id
           WHERE b.status NOT IN ('Finished', 'DNF') AND d.percentage >= ?
             AND (d.inbox_dismissal IS NOT NULL) = ?
             AND d.document = (
                 SELECT current.document FROM kosync_documents current
                 WHERE current.book_id = b.id AND current.timestamp IS NOT NULL
                 ORDER BY current.timestamp DESC, current.updated_at DESC, current.document LIMIT 1
             )
           ORDER BY d.timestamp DESC""",
        (automation.completion_threshold, dismissed),
    ).fetchall()
    untracked = _unlinked_documents(
        conn, dismissed=dismissed, threshold=automation.completion_threshold,
    ) if automation.show_untracked else []
    return untracked + [KoSyncDocumentInfo(**dict(row)) for row in completion]


@router.put("/documents/{document}/dismissal", status_code=204)
def set_inbox_dismissal(
    document: str,
    data: KoSyncInboxDismissal,
    conn: sqlite3.Connection = Depends(get_db),
):
    result = conn.execute(
        "UPDATE kosync_documents SET inbox_dismissal = ? WHERE document = ?",
        ("manual" if data.dismissed else None, document),
    )
    if not result.rowcount:
        raise HTTPException(status_code=404, detail="Document not found")
    conn.commit()


@router.post("/documents/{document}/add", status_code=201)
def add_reviewed_document(document: str, data: KoSyncAddItem, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("BEGIN IMMEDIATE")
    row = conn.execute("SELECT book_id, percentage FROM kosync_documents WHERE document = ?", (document,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found")
    if row["book_id"] is not None:
        raise HTTPException(status_code=409, detail="Document already linked")

    now = datetime.utcnow().isoformat()
    book_id = _create_synced_book(conn, document, data.title.strip(), now)
    if book_id is None:
        raise HTTPException(status_code=409, detail="Enter a title that is not already in the library, or link an existing item")
    if row["percentage"] is not None:
        _update_book_progress(conn, book_id, row["percentage"], now)
    if data.status == "Finished":
        _apply_activity_status(conn, book_id, 1, now, auto_start=False, auto_finish=True)
    conn.commit()
    return {"book_id": book_id}


@router.post("/documents/{document}/link")
def link_document(
    document: str,
    body: dict,
    conn: sqlite3.Connection = Depends(get_db),
):
    book_id = body.get("book_id")
    if not book_id:
        raise HTTPException(status_code=400, detail="book_id required")

    row = conn.execute("SELECT id FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Book not found")

    doc_row = conn.execute(
        """UPDATE kosync_documents SET book_id = ?, inbox_dismissal = NULL, manually_unlinked = 0
           WHERE document = ? AND (book_id IS NULL OR book_id = ?) RETURNING percentage""",
        (book_id, document, book_id),
    ).fetchone()
    if not doc_row:
        if conn.execute("SELECT 1 FROM kosync_documents WHERE document = ?", (document,)).fetchone():
            raise HTTPException(status_code=409, detail="Document already linked")
        raise HTTPException(status_code=404, detail="Document not found")

    if doc_row["percentage"] is not None:
        _update_book_progress(conn, book_id, doc_row["percentage"], datetime.utcnow().isoformat())

    conn.commit()
    return {"status": "linked", "document": document, "book_id": book_id}


@router.delete("/documents/for-book/{book_id}/{document}", status_code=204)
def unlink_document(book_id: int, document: str, conn: sqlite3.Connection = Depends(get_db)):
    result = conn.execute(
        """UPDATE kosync_documents
           SET book_id = NULL, inbox_dismissal = NULL, manually_unlinked = 1
           WHERE book_id = ? AND document = ?""",
        (book_id, document),
    )
    if not result.rowcount:
        raise HTTPException(status_code=404, detail="Document is not linked to this book")
    conn.commit()


@router.post("/reindex")
@integration_operation
def reindex_hashes(conn: sqlite3.Connection = Depends(get_db)):
    documents = {
        row["document"] for row in conn.execute(
            "SELECT document FROM kosync_documents WHERE book_id IS NULL AND inbox_dismissal IS NOT 'manual'"
        )
    }
    matches = match_documents(conn, documents)
    linked_books = set()
    now = datetime.utcnow().isoformat()

    for document, match in matches.items():
        row = conn.execute(
            """UPDATE kosync_documents
               SET book_id = (SELECT id FROM books WHERE id = ?), inbox_dismissal = NULL,
                   manually_unlinked = CASE WHEN EXISTS (SELECT 1 FROM books WHERE id = ?)
                                            THEN 0 ELSE manually_unlinked END,
                   title = COALESCE(title, ?), filename = COALESCE(filename, ?)
               WHERE document = ? AND book_id IS NULL AND inbox_dismissal IS NOT 'manual'
               RETURNING book_id""",
            (match.book_id, match.book_id, match.title, match.filename, document),
        ).fetchone()
        if row and row["book_id"] is not None:
            linked_books.add(row["book_id"])

    for book_id in linked_books:
        latest = conn.execute(
            """SELECT percentage FROM kosync_documents
               WHERE book_id = ? AND percentage IS NOT NULL
               ORDER BY timestamp DESC, updated_at DESC LIMIT 1""",
            (book_id,),
        ).fetchone()
        if latest:
            _update_book_progress(conn, book_id, latest["percentage"], now)

    conn.commit()
    return {"status": "ok", "hashes_indexed": len(matches)}


@router.get("/documents/for-book/{book_id}", response_model=list[KoSyncDocumentInfo])
def get_documents_for_book(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    threshold = settings(conn).automation.completion_threshold
    rows = conn.execute(
        """SELECT d.document, d.book_id, d.title, d.filename, d.progress, d.percentage,
                  d.device, CASE WHEN d.timestamp IS NOT NULL THEN d.updated_at END AS updated_at,
                  b.title AS book_title, COALESCE(d.percentage >= ?, 0) AS meets_completion_threshold
           FROM kosync_documents d JOIN books b ON b.id = d.book_id
           WHERE d.book_id = ?
           ORDER BY d.timestamp DESC, d.updated_at DESC, d.document""",
        (threshold, book_id),
    ).fetchall()
    return [KoSyncDocumentInfo(**dict(r)) for r in rows]


# --- Helpers ---


def _update_book_progress(
    conn: sqlite3.Connection,
    book_id: int,
    percentage: float,
    now: str,
) -> None:
    book = conn.execute(
        "SELECT pages FROM books WHERE id = ?",
        (book_id,),
    ).fetchone()
    if not book:
        return

    current_page = round(percentage * book["pages"]) if book["pages"] else None

    if current_page is not None:
        log_reading_progress(conn, book_id, current_page, source="kosync")

    conn.execute(
        "UPDATE books SET current_page = ?, progress = ?, updated_at = ? WHERE id = ?",
        (current_page, percentage, now, book_id),
    )


def _normalized_title(title: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", title).casefold().split())


def _create_synced_book(
    conn: sqlite3.Connection, document: str, title: str, now: str,
) -> int | None:
    normalized = _normalized_title(title)
    if not normalized or any(not char.isprintable() for char in title) or len(title) > 500:
        return None
    if any(_normalized_title(row["title"]) == normalized for row in conn.execute("SELECT title FROM books")):
        return None

    book_id = conn.execute(
        """INSERT INTO books (title, format, status, date_started, created_at, updated_at)
           VALUES (?, 'eBook', 'Reading', ?, ?, ?) RETURNING id""",
        (title, date.today().isoformat(), now, now),
    ).fetchone()["id"]
    conn.execute(
        "UPDATE kosync_documents SET book_id = ?, inbox_dismissal = NULL, manually_unlinked = 0 WHERE document = ?",
        (book_id, document),
    )
    return book_id


def _apply_activity_status(
    conn: sqlite3.Connection, book_id: int, percentage: float, now: str, *, auto_start: bool, auto_finish: bool,
) -> bool:
    today = date.today().isoformat()
    if auto_finish and percentage == 1:
        return conn.execute(
            """UPDATE books SET status = 'Finished', date_started = COALESCE(date_started, ?),
                      date_finished = ?, updated_at = ?
               WHERE id = ? AND status IN ('Reading', 'TBR', 'Up Next')""",
            (today, today, now, book_id),
        ).rowcount > 0
    if auto_start:
        return conn.execute(
            """UPDATE books SET status = 'Reading', date_started = COALESCE(date_started, ?), updated_at = ?
               WHERE id = ? AND status IN ('TBR', 'Up Next')""",
            (today, now, book_id),
        ).rowcount > 0
    return False
