import io
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

from starlette.datastructures import UploadFile

from app import database
from app.routers import ebook_storage, opds


class OpdsTests(unittest.TestCase):
    def test_catalog_downloads_original_uploads(self):
        epub = io.BytesIO()
        with ZipFile(epub, "w") as archive:
            archive.writestr("mimetype", "application/epub+zip")
        files = {"epub": epub.getvalue(), "pdf": b"%PDF-1.4 example"}
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "test.db")
            with patch.object(database, "DB_PATH", path), closing(sqlite3.connect(path)) as conn:
                database.init_db()
                conn.row_factory = sqlite3.Row
                conn.execute("INSERT INTO books(id,title) VALUES(1,'A & B'),(2,'Without a file')")
                conn.commit()
                for fmt, body in files.items():
                    upload = UploadFile(io.BytesIO(body), filename=f"test.{fmt}")
                    ebook_storage.upload_ebook(1, upload, conn)

                feed = ElementTree.fromstring(opds.catalog(conn).body)
                entries = feed.findall("{*}entry")
                self.assertEqual([entry.findtext("{*}title") for entry in entries], ["A & B"])
                links = entries[0].findall("{*}link")
                self.assertEqual(len(links), 2)
                for link in links:
                    fmt = link.attrib["href"].split("=")[-1]
                    with patch.object(ebook_storage, "stream_ebook") as stream:
                        ebook_storage.download_ebook(1, fmt, conn)
                    with stream.call_args.args[0] as handle:
                        self.assertEqual(handle.read(), files[fmt])
