from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_db
from app.services import obsidian
from app.models import Highlight, HighlightInput

router = APIRouter(prefix="/api/books", tags=["highlights"])


@router.get("/{book_id}/highlights", response_model=list[Highlight])
def list_highlights(book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    return [dict(row) for row in conn.execute(
        "SELECT * FROM highlights WHERE book_id = ? ORDER BY created_at DESC, id DESC", (book_id,)
    )]


@router.post("/{book_id}/highlights", response_model=Highlight, status_code=201)
def create_highlight(book_id: int, data: HighlightInput, conn: sqlite3.Connection = Depends(get_db)):
    if not conn.execute("SELECT 1 FROM books WHERE id = ?", (book_id,)).fetchone():
        raise HTTPException(status_code=404, detail="Item not found")
    row = conn.execute(
        """INSERT INTO highlights (book_id, source, quote, note, location, source_url)
           VALUES (?, 'manual', ?, ?, ?, ?) RETURNING *""",
        (book_id, *_highlight_values(data)),
    ).fetchone()
    conn.commit()
    obsidian.queue_after_commit(conn)
    return dict(row)


@router.put("/{book_id}/highlights/{highlight_id}", response_model=Highlight)
def update_highlight(book_id: int, highlight_id: int, data: HighlightInput, conn: sqlite3.Connection = Depends(get_db)):
    row = conn.execute(
        """UPDATE highlights SET quote = ?, note = ?, location = ?, source_url = ?
           WHERE id = ? AND book_id = ? AND source = 'manual' RETURNING *""",
        (*_highlight_values(data), highlight_id, book_id),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Manual quote not found")
    conn.commit()
    obsidian.queue_after_commit(conn)
    return dict(row)


@router.delete("/{book_id}/highlights/{highlight_id}", status_code=204)
def delete_highlight(book_id: int, highlight_id: int, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("DELETE FROM highlights WHERE book_id = ? AND id = ? AND source = 'manual'", (book_id, highlight_id))
    conn.commit()
    obsidian.queue_after_commit(conn)


def _highlight_values(data: HighlightInput) -> tuple:
    quote = data.quote.strip()
    if not quote:
        raise HTTPException(status_code=422, detail="Enter a quote")
    return quote, data.note, data.location, data.source_url
