import argparse
import sqlite3
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from app.database import init_db
from app.services.list_names import get_or_create_list


DEV_DB_PATH = Path(__file__).resolve().parent / "data" / "dev" / "reading_tracker.db"


def seed_library(conn: sqlite3.Connection, today: date) -> None:
    def days_ago(days: int) -> str:
        return (today - timedelta(days=days)).isoformat()

    conn.executemany(
        """INSERT INTO books
           (id, title, author, status, pages, current_page, sort_order, date_started, date_finished, rating, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        [
            (1, "A Map of Borrowed Wells", "Liora Fenwicke", "TBR", 220, None, 0, None, None, None, None),
            (2, "The Lantern Census", "Tavin Brindle", "Up Next", 176, None, 0, None, None, None, None),
            (3, "Mending Weather Vanes", "Neris Tallowmere", "Up Next", 144, None, 1, None, None, None, None),
            (4, "The Ferry at Low Noon", "Liora Fenwicke", "Reading", 180, 54, 0, days_ago(4), None, None,
             "A ferry keeper learns to navigate by listening to the bells along the shore."),
            (5, "Orchard of Spare Keys", "Mara Tintrel", "Paused", 210, 32, 0, days_ago(11), None, None, None),
            (6, "The Village Under the Sundial", "Neris Tallowmere", "Finished", 96, 96, 0,
             days_ago(23), days_ago(6), 4, "A village votes on where to place its only public clock."),
            (7, "Seven Benches for Winter", "Oren Quillase", "DNF", 304, 18, 0, days_ago(15), None, None, None),
        ],
    )

    list_id = get_or_create_list(conn, "Small Town Stories")
    conn.executemany("INSERT INTO book_lists (book_id, list_id) VALUES (?, ?)", [(4, list_id), (6, list_id)])

    conn.executemany(
        """INSERT INTO highlights (book_id, source, quote, note, location, highlighted_at)
           VALUES (?, 'manual', ?, ?, ?, ?)""",
        [
            (4, "She counted three bells from shore and left the fourth for the fog.",
             "The first clue that the ferry keeper can navigate by sound.", "Page 34", days_ago(1)),
            (6, "By noon the shadow had crossed the square twice, once on the dial and once in the minutes.",
             None, "Page 82", days_ago(6)),
        ],
    )

    conn.executemany(
        """INSERT INTO reading_log (book_id, date, from_page, to_page, pages)
           VALUES (?, ?, ?, ?, ?)""",
        [
            (4, days_ago(4), 0, 19, 19),
            (4, days_ago(1), 19, 37, 18),
            (4, days_ago(0), 37, 54, 17),
            (5, days_ago(11), 0, 32, 32),
            (6, days_ago(23), 0, 28, 28),
            (6, days_ago(14), 28, 60, 32),
            (6, days_ago(6), 60, 96, 36),
            (7, days_ago(15), 0, 18, 18),
        ],
    )


def reset_dev_db() -> None:
    DEV_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=DEV_DB_PATH.parent) as directory:
        temporary_db = Path(directory) / DEV_DB_PATH.name
        init_db(temporary_db)
        with closing(sqlite3.connect(temporary_db)) as conn:
            conn.execute("PRAGMA foreign_keys = ON")
            with conn:
                seed_library(conn, date.today())

        # An existing SQLite journal belongs to the old database file.
        if any(DEV_DB_PATH.with_name(DEV_DB_PATH.name + suffix).exists() for suffix in ("-journal", "-wal", "-shm")):
            raise RuntimeError("Close any connections to the development database and let SQLite recover it before resetting.")
        temporary_db.replace(DEV_DB_PATH)


if __name__ == "__main__":
    argparse.ArgumentParser(description="Reset the disposable Bombadil development database.").parse_args()
    reset_dev_db()
    print(f"Sample library ready at {DEV_DB_PATH}")
