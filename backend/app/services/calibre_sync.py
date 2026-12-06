import hashlib
import logging
import sqlite3
import tempfile
import os
import time
from contextlib import closing
from pathlib import Path

from app.database import get_db
from app.services import calibre_service as calibre
from app.services.ebook_storage import ebook_path, save_epub, stored_ebook
from app.services.integrations import get_settings, integration_operation

FORMATS = {"epub", "pdf", "mobi", "azw3", "cbz", "cbr", "fb2"}
logger = logging.getLogger(__name__)


def library(conn):
    settings = get_settings("ebook-library", conn)
    return settings.effective_folder if settings.enabled else None


def catalog():
    with closing(calibre._get_calibre_conn()) as remote:
        return [r[0] for r in remote.execute("SELECT id FROM books")]


def monitor(conn, folder, enabled):
    conn.execute("BEGIN IMMEDIATE")
    current = conn.execute("SELECT enabled FROM calibre_monitor WHERE library=?", (folder,)).fetchone()
    if enabled and not (current and current[0]):
        conn.executemany("INSERT OR IGNORE INTO calibre_entries VALUES (?,?,'baseline',NULL,NULL)",
                         ((folder, i) for i in catalog()))
    if not enabled:
        conn.execute("UPDATE calibre_entries SET state='baseline' WHERE library=? AND state='auto'", (folder,))
    conn.execute("INSERT INTO calibre_monitor(library,enabled) VALUES (?,?) ON CONFLICT(library) DO UPDATE SET enabled=excluded.enabled", (folder, enabled))
    conn.commit()


def save(conn, book, fmt, filename, stream, imported=False):
    if fmt == "epub":
        save_epub(conn, book, filename, stream, source_mtime_ns=0 if imported else None, commit=False)
    else:
        conn.execute("INSERT OR REPLACE INTO ebook_formats VALUES (?,?,?,?)", (book, fmt, filename, stream.read()))


def file_sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def import_entry(conn, folder, entry):
    remote = entry["remote_id"]
    info = calibre.get_calibre_book(remote)
    if not info:
        return
    paths = [calibre.get_book_file_path(remote, fmt) for fmt in calibre.get_book_formats(remote) if fmt.lower() in FORMATS]
    if not paths and entry["state"] == "manual":
        conn.execute("UPDATE calibre_entries SET state='skipped',detail=? WHERE library=? AND remote_id=?", (info["title"],folder,remote))
        return
    if not paths or any(p is None or not p.is_file() for p in paths):
        return
    book = entry["book_id"]
    if book is None:
        linked = conn.execute("SELECT id FROM books WHERE calibre_id=? AND NOT EXISTS (SELECT 1 FROM calibre_entries WHERE book_id=books.id AND library<>?)", (remote, folder)).fetchone()
        if linked:
            book = linked[0]
        elif conn.execute("SELECT 1 FROM books WHERE title=? COLLATE NOCASE", (info["title"],)).fetchone():
            conn.execute("UPDATE calibre_entries SET state='review',detail=? WHERE library=? AND remote_id=?", (info["title"], folder, remote))
            return
        else:
            book = conn.execute("INSERT INTO books(title,author,format,calibre_id) VALUES (?,?,'eBook',?)", (info["title"], info["author"], remote)).lastrowid
    for path in paths:
        if not path.resolve().is_relative_to(Path(folder).resolve()):
            raise ValueError("File is outside the connected library.")
    existing_epub = stored_ebook(conn, book)
    for path in paths:
        if (path.suffix.lower() == ".epub" and existing_epub
                and file_sha256(path) != existing_epub["sha256"]):
            raise ValueError(
                "Calibre and Bombadil have different EPUBs for this book. "
                "Upload the copy you want to keep to this book in Bombadil."
            )

    conn.execute("UPDATE books SET calibre_id=? WHERE id=?", (remote,book))
    for path in paths:
        fmt = path.suffix[1:].lower()
        with path.open("rb") as stream:
            save(conn, book, fmt, path.name, stream, True)
        conn.execute("INSERT OR REPLACE INTO calibre_import_formats VALUES (?,?,?,?,?)",
                     (folder, remote, fmt, path.name, book))
    conn.execute("UPDATE calibre_entries SET state='copied',book_id=?,detail=? WHERE library=? AND remote_id=?", (book, info["title"], folder, remote))


def upload(conn, row):
    book = dict(conn.execute("SELECT * FROM books WHERE id=?", (row["book_id"],)).fetchone())
    key = (book["id"], row["fmt"])
    try:
        if not calibre.calibre_available():
            raise OSError("Calibre library is offline.")
        with tempfile.TemporaryDirectory() as tmp:
            if row["fmt"] == "epub":
                ebook = stored_ebook(conn, book["id"])
                path = ebook_path(ebook)
            else:
                path = Path(tmp) / ("book." + row["fmt"])
                path.write_bytes(conn.execute("SELECT content FROM ebook_formats WHERE book_id=? AND fmt=?", key).fetchone()[0])
            expected = file_sha256(path)
            if row["fmt"] == "epub" and expected != ebook["sha256"]:
                raise ValueError("The stored EPUB has changed on disk. Upload the original file again.")
            link = conn.execute("SELECT remote_id FROM calibre_entries WHERE library=? AND book_id=?", (row["library"], book["id"])).fetchone()
            remote = link[0] if link else book["calibre_id"]
            if remote and calibre.get_calibre_book(remote) is not None:
                calibre._run_calibredb("add_format", str(remote), str(path))
            else:
                book["sync_tag"] = "bombadil-" + row["token"]
                previous = remote
                remote = calibre.add_book_to_calibre(path, book)
                if previous and previous != remote:
                    conn.execute("DELETE FROM calibre_entries WHERE library=? AND remote_id=? AND book_id=?", (row["library"], previous, book["id"]))
                conn.execute("UPDATE books SET calibre_id=? WHERE id=?", (remote, book["id"]))
            saved = calibre.get_book_file_path(remote, row["fmt"])
            if saved is None or file_sha256(saved) != expected:
                raise OSError(
                    "Calibre did not store an exact copy of the ebook. "
                    "Check for Calibre plugins or jobs that rewrite files, then retry."
                )
            conn.execute("INSERT OR REPLACE INTO calibre_entries VALUES (?,?,'copied',?,NULL)", (row["library"], remote, book["id"]))
        conn.execute("UPDATE calibre_uploads SET state='success',detail=NULL WHERE book_id=? AND fmt=?", key)
    except Exception as exc:
        delays = (60, 300, 1800)
        n = row["attempts"]
        pending = n < len(delays) and not isinstance(exc, ValueError)
        conn.execute("UPDATE calibre_uploads SET state=?,due=?,attempts=attempts+1,detail=? WHERE book_id=? AND fmt=?", ("pending" if pending else "failed", time.time() + (delays[n] if pending else 0), str(exc), *key))


@integration_operation
def tick(conn):
    folder = library(conn)
    if not folder:
        return
    for row in conn.execute("SELECT * FROM calibre_uploads WHERE library=? AND state='pending' AND due<=?", (folder, time.time())).fetchall():
        upload(conn, row)
        conn.commit()
    enabled = conn.execute("SELECT enabled FROM calibre_monitor WHERE library=?", (folder,)).fetchone()
    if enabled and enabled[0]:
        conn.executemany("INSERT OR IGNORE INTO calibre_entries VALUES (?,?,'auto',NULL,NULL)", ((folder,i) for i in catalog()))
        conn.execute("UPDATE calibre_monitor SET checked=CURRENT_TIMESTAMP WHERE library=?", (folder,))
        conn.commit()
    for entry in conn.execute("SELECT * FROM calibre_entries WHERE library=? AND state IN ('auto','manual','legacy')", (folder,)).fetchall():
        try:
            import_entry(conn, folder, entry)
            conn.commit()
        except (OSError, ValueError, sqlite3.Error) as exc:
            conn.rollback()
            conn.execute("UPDATE calibre_entries SET detail=? WHERE library=? AND remote_id=?", (str(exc), folder, entry["remote_id"]))
            conn.commit()


def worker(stop):
    while not stop.is_set():
        try:
            for conn in get_db():
                tick(conn)
        except Exception:
            logger.exception("Calibre sync check failed")
        stop.wait(max(1, int(os.getenv("CALIBRE_CHECK_SECONDS", "30"))))
