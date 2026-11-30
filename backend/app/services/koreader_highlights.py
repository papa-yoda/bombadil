"""Persist annotations received from the KOReader companion plugin."""

import hashlib
import sqlite3


def _text(value) -> str | None:
    return (value.strip() or None) if isinstance(value, str) else None


def highlight_key(entry: dict) -> str:
    identity = [entry.get("pos0"), entry.get("pos1"), entry.get("datetime")]
    # Mixed string/integer keys are possible in Lua tables.
    return hashlib.sha256(repr(identity).encode("utf-8")).hexdigest()


def delete_highlight(conn: sqlite3.Connection, book_id: int, entry: dict) -> None:
    conn.execute(
        "DELETE FROM highlights WHERE book_id = ? AND source = 'koreader' AND source_key = ?",
        (book_id, highlight_key(entry)),
    )


def store_highlight(conn: sqlite3.Connection, book_id: int, entry: dict) -> None:
    page = entry.get("pageno")
    location = " · ".join(part for part in (_text(entry.get("chapter")), f"Page {page}" if isinstance(page, int) else None) if part)
    conn.execute(
        """INSERT INTO highlights (book_id, source, source_key, quote, note, location)
           VALUES (?, 'koreader', ?, ?, ?, ?)
           ON CONFLICT(book_id, source_key) DO UPDATE SET
             quote = excluded.quote, note = excluded.note, location = excluded.location
           WHERE quote IS NOT excluded.quote OR note IS NOT excluded.note OR location IS NOT excluded.location""",
        (book_id, highlight_key(entry), _text(entry.get("text")), _text(entry.get("note")), location or None),
    )
