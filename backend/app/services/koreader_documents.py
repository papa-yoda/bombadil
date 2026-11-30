from __future__ import annotations

import hashlib
import logging
import re
import sqlite3
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

from app.services.calibre_service import list_book_files
from app.services.ebook_storage import ebook_path, storage_backend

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

    builtin = storage_backend(conn) == "builtin"
    try:
        files = [] if builtin else list_book_files()
    except (OSError, sqlite3.Error):
        logger.warning("Could not read Calibre files for KOReader matching", exc_info=True)
        files = []

    books_by_calibre_id: dict[int, list[int]] = {}
    for row in conn.execute("SELECT id, calibre_id FROM books WHERE calibre_id IS NOT NULL"):
        books_by_calibre_id.setdefault(row["calibre_id"], []).append(row["id"])

    candidates: dict[str, dict[int | tuple[int], tuple[str, str]]] = {}
    for calibre_id, title, path in files:
        hashes = set()
        try:
            stat = path.stat()
            hashes.update(_document_hashes(path, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns))
        except OSError:
            pass
        sidecar = path.with_suffix(".sdr") / f"metadata{path.suffix}.lua"
        if checksum := _sidecar_checksum(sidecar):
            hashes.add(checksum)
        for document in documents.intersection(hashes):
            candidates.setdefault(document, {})[calibre_id] = (title, path.name)

    if builtin:
        for ebook in conn.execute("""
            SELECT e.*, b.title FROM stored_ebooks e JOIN books b ON b.id = e.book_id
        """):
            path = ebook_path(ebook)
            try:
                stat = path.stat()
                binary_hash, _ = _document_hashes(path, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
            except OSError:
                continue
            hashes = {binary_hash, hashlib.md5(ebook["filename"].encode("utf-8")).hexdigest()}
            for document in documents.intersection(hashes):
                candidates.setdefault(document, {})[(ebook["book_id"],)] = (ebook["title"], ebook["filename"])

    matches = {}
    for document, books in candidates.items():
        if len(books) == 1:
            source, (title, filename) = next(iter(books.items()))
            calibre_id = source if isinstance(source, int) else None
            tracker_ids = books_by_calibre_id.get(calibre_id, []) if calibre_id is not None else []
            book_id = source[0] if isinstance(source, tuple) else (tracker_ids[0] if len(tracker_ids) == 1 else None)
            matches[document] = DocumentMatch(book_id, title, filename)
            if len(tracker_ids) > 1 and ambiguous is not None:
                ambiguous.add(document)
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


@lru_cache(maxsize=4096)
def _document_hashes(path: Path, size: int, mtime_ns: int, ctime_ns: int) -> tuple[str, str]:
    # File metadata in the cache key invalidates hashes when a file changes.
    # KOReader's partialMD5 reads the first KiB, then one KiB at each
    # 4x increase in offset from 1 KiB through 1 GiB.
    digest = hashlib.md5()
    with path.open("rb") as file:
        for offset in (0, *(1024 << (2 * i) for i in range(11))):
            if offset >= size:
                break
            file.seek(offset)
            digest.update(file.read(1024))
    return digest.hexdigest(), hashlib.md5(path.name.encode("utf-8")).hexdigest()
