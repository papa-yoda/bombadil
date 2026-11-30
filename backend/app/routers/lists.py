from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_db
from app.models import ListCreate, ListResponse
from app.services.list_names import label_key

router = APIRouter(prefix="/api/lists", tags=["lists"])


@router.get("", response_model=list[ListResponse])
def get_lists(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT l.id, l.name, COUNT(bl.book_id) as book_count
           FROM lists l
           LEFT JOIN book_lists bl ON l.id = bl.list_id
           GROUP BY l.id ORDER BY l.name COLLATE NOCASE"""
    ).fetchall()
    return [dict(r) for r in rows]


def _list_name(data: ListCreate) -> str:
    name = data.name.strip()
    if not name:
        raise HTTPException(422, "Enter a list name.")
    return name


@router.post("", response_model=ListResponse, status_code=201)
def create_list(data: ListCreate, conn: sqlite3.Connection = Depends(get_db)):
    name = _list_name(data)
    try:
        cur = conn.execute("INSERT INTO lists (name, name_key) VALUES (?, ?)", (name, label_key(name)))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(409, "A list with this name already exists.") from exc
    conn.commit()
    return {"id": cur.lastrowid, "name": name, "book_count": 0}


@router.patch("/{list_id}", response_model=ListResponse)
def rename_list(list_id: int, data: ListCreate, conn: sqlite3.Connection = Depends(get_db)):
    name = _list_name(data)
    try:
        result = conn.execute("UPDATE lists SET name = ?, name_key = ? WHERE id = ?", (name, label_key(name), list_id))
    except sqlite3.IntegrityError as exc:
        raise HTTPException(409, "A list with this name already exists.") from exc
    if not result.rowcount:
        raise HTTPException(404, "List not found.")
    count = conn.execute("SELECT COUNT(*) FROM book_lists WHERE list_id = ?", (list_id,)).fetchone()[0]
    conn.commit()
    return {"id": list_id, "name": name, "book_count": count}


@router.delete("/{list_id}", status_code=204)
def delete_list(list_id: int, conn: sqlite3.Connection = Depends(get_db)):
    row = conn.execute("SELECT id FROM lists WHERE id = ?", (list_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="List not found")
    conn.execute("DELETE FROM lists WHERE id = ?", (list_id,))
    conn.commit()


@router.get("/{list_id}/books")
def get_list_books(list_id: int, conn: sqlite3.Connection = Depends(get_db)):
    row = conn.execute("SELECT id FROM lists WHERE id = ?", (list_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="List not found")
    rows = conn.execute(
        """SELECT b.* FROM books b
           JOIN book_lists bl ON b.id = bl.book_id
           WHERE bl.list_id = ?
           ORDER BY b.title COLLATE NOCASE""",
        (list_id,),
    ).fetchall()
    return [dict(r) for r in rows]


@router.post("/{list_id}/books/{book_id}", status_code=204)
def add_book_to_list(list_id: int, book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    if not conn.execute("SELECT id FROM lists WHERE id = ?", (list_id,)).fetchone():
        raise HTTPException(status_code=404, detail="List not found")
    if not conn.execute("SELECT id FROM books WHERE id = ?", (book_id,)).fetchone():
        raise HTTPException(status_code=404, detail="Book not found")
    conn.execute(
        "INSERT OR IGNORE INTO book_lists (book_id, list_id) VALUES (?, ?)",
        (book_id, list_id),
    )
    conn.commit()


@router.delete("/{list_id}/books/{book_id}", status_code=204)
def remove_book_from_list(list_id: int, book_id: int, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute(
        "DELETE FROM book_lists WHERE list_id = ? AND book_id = ?",
        (list_id, book_id),
    )
    conn.commit()
