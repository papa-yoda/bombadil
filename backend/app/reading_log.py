from __future__ import annotations

import sqlite3
from datetime import date


def log_reading_progress(
    conn: sqlite3.Connection,
    book_id: int,
    new_page: int,
    source: str = "manual",
    *,
    total_pages: int | None = None,
) -> None:
    """Record pages read into reading_log. Merges same-day entries."""
    row = conn.execute(
        "SELECT current_page, pages FROM books WHERE id = ?", (book_id,)
    ).fetchone()
    if not row or (total_pages if total_pages is not None else row["pages"] or 0) <= 0:
        return

    old_page = row["current_page"] or 0
    delta = new_page - old_page
    if delta <= 0:
        return

    today = date.today().isoformat()

    existing = conn.execute(
        "SELECT id, pages, to_page FROM reading_log WHERE book_id = ? AND date = ? AND source = ?",
        (book_id, today, source),
    ).fetchone()

    if existing:
        conn.execute(
            "UPDATE reading_log SET pages = pages + ?, to_page = ? WHERE id = ?",
            (delta, new_page, existing["id"]),
        )
    else:
        conn.execute(
            "INSERT INTO reading_log (book_id, date, pages, from_page, to_page, source) VALUES (?, ?, ?, ?, ?, ?)",
            (book_id, today, delta, old_page, new_page, source),
        )
