from __future__ import annotations

import hashlib
import logging
import re
import sqlite3
from functools import lru_cache
from pathlib import Path
from typing import BinaryIO, NamedTuple

from app.services.calibre_service import list_book_files
from app.services.ebook_storage import ebook_path

logger = logging.getLogger(__name__)

SIDECAR_CHECKSUM = re.compile(
    r'^\s*\["partial_md5_checksum"\]\s*=\s*"([a-f0-9]{32})"\s*,?\s*$',
    re.MULTILINE,
)


class DocumentMatch(NamedTuple):
    book_id: int | None
    title: str
    filename: str


def match_documents(
    conn: sqlite3.Connection, documents: set[str], ambiguous: set[str] | None = None,
) -> dict[str, DocumentMatch]:
    if not documents:
        return {}

    try:
        files = list_book_files()
    except (OSError, sqlite3.Error):
        logger.warning("Could not read Calibre files for KOReader matching", exc_info=True)
        files = []

    books_by_calibre_id: dict[int, list[int]] = {}
    for row in conn.execute("SELECT id, calibre_id FROM books WHERE calibre_id IS NOT NULL"):
        books_by_calibre_id.setdefault(row["calibre_id"], []).append(row["id"])

    candidates: dict[str, dict[tuple[str, int], DocumentMatch]] = {}

    def add(hashes: set[str], source: tuple[str, int], match: DocumentMatch) -> None:
        for document in documents.intersection(hashes):
            candidates.setdefault(document, {})[source] = match

    for calibre_id, title, path in files:
        hashes = _path_hashes(path, path.name)
        sidecar = path.with_suffix(".sdr") / f"metadata{path.suffix}.lua"
        if checksum := _sidecar_checksum(sidecar):
            hashes.add(checksum)
        tracker_ids = books_by_calibre_id.get(calibre_id, [])
        for book_id in tracker_ids:
            add(hashes, ("book", book_id), DocumentMatch(book_id, title, path.name))
        if not tracker_ids:
            add(hashes, ("calibre", calibre_id), DocumentMatch(None, title, path.name))

    for ebook in conn.execute("""
        SELECT e.*, b.title FROM stored_ebooks e JOIN books b ON b.id = e.book_id
    """):
        book_id, filename = ebook["book_id"], ebook["filename"]
        add(_path_hashes(ebook_path(ebook), filename), ("book", book_id),
            DocumentMatch(book_id, ebook["title"], filename))

    for ebook in conn.execute("""
        SELECT e.rowid, e.book_id, e.filename, length(e.content) AS size, b.title
        FROM ebook_formats e JOIN books b ON b.id = e.book_id
    """):
        book_id, filename = ebook["book_id"], ebook["filename"]
        with conn.blobopen("ebook_formats", "content", ebook["rowid"], readonly=True) as content:
            hashes = {_partial_md5(content, ebook["size"]), _filename_hash(filename)}
        add(hashes, ("book", book_id), DocumentMatch(book_id, ebook["title"], filename))

    matches = {}
    for document, books in candidates.items():
        if len(books) == 1:
            matches[document] = next(iter(books.values()))
        elif ambiguous is not None:
            ambiguous.add(document)
    return matches


def _sidecar_checksum(sidecar: Path) -> str | None:
    # KOReader can keep the digest it originally synced in an adjacent settings file.
    try:
        contents = sidecar.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    match = SIDECAR_CHECKSUM.search(contents)
    return match[1] if match else None


def _path_hashes(path: Path, filename: str) -> set[str]:
    try:
        stat = path.stat()
        return {
            _file_hash(path, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns),
            _filename_hash(filename),
        }
    except OSError:
        return set()


def _filename_hash(filename: str) -> str:
    return hashlib.md5(filename.encode("utf-8")).hexdigest()


@lru_cache(maxsize=4096)
def _file_hash(path: Path, size: int, mtime_ns: int, ctime_ns: int) -> str:
    # File metadata in the cache key invalidates hashes when a file changes.
    with path.open("rb") as file:
        return _partial_md5(file, size)


def _partial_md5(file: BinaryIO | sqlite3.Blob, size: int) -> str:
    # KOReader reads 1 KiB at offset zero, then at powers of four from 1 KiB to 1 GiB.
    digest = hashlib.md5()
    for offset in (0, *(1024 << (2 * i) for i in range(11))):
        if offset >= size:
            break
        file.seek(offset)
        digest.update(file.read(1024))
    return digest.hexdigest()
