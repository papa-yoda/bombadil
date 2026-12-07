"""OPDS 1.2 acquisition catalog for ebooks stored in Bombadil."""

import sqlite3
from datetime import datetime, timezone
from xml.etree import ElementTree as XML

from fastapi import APIRouter, Depends
from fastapi.responses import Response

from app.database import get_db
from app.services.ebook_storage import EBOOK_MEDIA_TYPES, ebook_path

router = APIRouter(tags=["OPDS"])
ATOM = "http://www.w3.org/2005/Atom"
OPDS = "http://opds-spec.org"
FEED_TYPE = "application/atom+xml;profile=opds-catalog;kind=acquisition"


def _element(parent, tag, value=None, **attributes):
    child = XML.SubElement(parent, tag, attributes)
    child.text = value
    return child


@router.get("/opds")
def catalog(conn: sqlite3.Connection = Depends(get_db)):
    feed = XML.Element("feed", xmlns=ATOM)
    _element(feed, "id", "urn:bombadil:catalog")
    _element(feed, "title", "Bombadil")
    now = datetime.now(timezone.utc)
    _element(feed, "updated", now.isoformat())
    _element(feed, "link", rel="self", href="/opds", type=FEED_TYPE)
    _element(feed, "link", rel="start", href="/opds", type=FEED_TYPE)
    _element(_element(feed, "author"), "name", "Bombadil")

    formats = {}
    for row in conn.execute("SELECT book_id, lower(fmt) AS fmt FROM ebook_formats ORDER BY fmt"):
        if row["fmt"] in EBOOK_MEDIA_TYPES and row["fmt"] != "epub":
            formats.setdefault(row["book_id"], []).append(row["fmt"])
    for ebook in conn.execute("SELECT * FROM stored_ebooks"):
        if ebook_path(ebook).is_file():
            formats.setdefault(ebook["book_id"], []).insert(0, ebook["fmt"])

    for book in conn.execute("SELECT id, title, author, cover_url, updated_at FROM books ORDER BY title COLLATE NOCASE, id"):
        book_id = book["id"]
        if book_id not in formats:
            continue
        entry = _element(feed, "entry")
        _element(entry, "id", f"urn:bombadil:book:{book_id}")
        _element(entry, "title", book["title"])
        updated = datetime.fromisoformat(book["updated_at"]) if book["updated_at"] else now
        if updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        _element(entry, "updated", updated.isoformat())
        if book["author"]:
            _element(_element(entry, "author"), "name", book["author"])
        if cover := book["cover_url"]:
            _element(entry, "link", rel=f"{OPDS}/image", href=cover)
        for fmt in formats[book_id]:
            _element(entry, "link", rel=f"{OPDS}/acquisition",
                    href=f"/api/books/{book_id}/ebook?fmt={fmt}", type=EBOOK_MEDIA_TYPES[fmt])
    return Response(XML.tostring(feed, encoding="utf-8", xml_declaration=True), media_type=FEED_TYPE)
