import io
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

from fastapi import HTTPException
from starlette.datastructures import UploadFile

from app import database
from app.routers import ebook_storage, koreader, opds
from app.services.koreader import digest


class OpdsTests(unittest.TestCase):
    def test_catalog_downloads_original_uploads(self):
        epub = io.BytesIO()
        with ZipFile(epub, "w") as archive:
            archive.writestr("mimetype", "application/epub+zip")
        cbz = io.BytesIO()
        with ZipFile(cbz, "w") as archive:
            archive.writestr("page-01.png", b"comic page")
        files = {"epub": epub.getvalue(), "cbz": cbz.getvalue(), "pdf": b"%PDF-1.4 example"}
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "test.db")
            with patch.object(database, "DB_PATH", path), closing(sqlite3.connect(path)) as conn:
                database.init_db()
                conn.row_factory = sqlite3.Row
                conn.execute("INSERT INTO books(id,title) VALUES(1,'A & B'),(2,'Comic'),(3,'PDF'),(4,'Without a file')")
                conn.commit()
                for book_id, (fmt, body) in enumerate(files.items(), start=1):
                    upload = UploadFile(io.BytesIO(body), filename=f"test.{fmt}")
                    ebook_storage.upload_ebook(book_id, upload, conn)

                feed = ElementTree.fromstring(opds.catalog(conn).body)
                entries = feed.findall("{*}entry")
                self.assertEqual([entry.findtext("{*}title") for entry in entries], ["A & B", "Comic", "PDF"])
                for book_id, entry in enumerate(entries, start=1):
                    links = entry.findall("{*}link")
                    self.assertEqual(len(links), 1)
                    fmt = links[0].attrib["href"].split("=")[-1]
                    with patch.object(ebook_storage, "stream_ebook") as stream:
                        ebook_storage.download_ebook(book_id, fmt, conn)
                    with stream.call_args.args[0] as handle:
                        self.assertEqual(handle.read(), files[fmt])

                with self.assertRaises(HTTPException) as denied:
                    ebook_storage.upload_ebook(1, UploadFile(io.BytesIO(cbz.getvalue()), filename="comic.cbz"), conn)
                self.assertEqual(denied.exception.status_code, 409)
                conn.rollback()

                conn.execute(
                    "INSERT INTO koreader_devices (id, name, token_digest, last_seen, ebook_delivery) VALUES (1, ?, ?, 0, 1)",
                    ("Reader", digest("test-token")),
                )
                conn.commit()
                koreader.send_ebook(2, koreader.SendDevice(device_id=1), conn)
                auth = "Bearer test-token"
                self.assertEqual(koreader.poll(conn=conn, authorization=auth)["deliveries"], [])
                [delivery] = koreader.poll(cbz=True, conn=conn, authorization=auth)["deliveries"]
                self.assertEqual(delivery["filename"], "Comic.cbz")
                with patch.object(koreader, "stream_ebook") as stream:
                    koreader.download(delivery["id"], conn, auth)
                self.assertEqual(stream.call_args.args[2], "application/vnd.comicbook+zip")
                with stream.call_args.args[0] as handle:
                    self.assertEqual(handle.read(), files["cbz"])
                koreader.received(delivery["id"], conn, auth)
                self.assertEqual(koreader.poll(cbz=True, conn=conn, authorization=auth)["deliveries"], [])

                conn.execute("UPDATE koreader_devices SET auto_receive = 1 WHERE id = 1")
                conn.execute("INSERT INTO koreader_settings (id, ebook_delivery, auto_send) VALUES (1, 1, 1)")
                conn.commit()
                ebook_storage.upload_ebook(
                    4, UploadFile(io.BytesIO(cbz.getvalue()), filename="auto.cbz"), conn
                )
                [auto] = koreader.poll(cbz=True, conn=conn, authorization=auth)["deliveries"]
                self.assertEqual(auto["fmt"], "cbz")
                koreader.received(auto["id"], conn, auth)

                conn.execute("INSERT INTO books (id, title) VALUES (5, 'Legacy comic')")
                conn.execute("INSERT INTO ebook_formats VALUES (5, 'cbz', 'legacy.cbz', ?)", (cbz.getvalue(),))
                conn.commit()
                koreader.send_ebook(5, koreader.SendDevice(device_id=1), conn)
                [legacy] = koreader.poll(cbz=True, conn=conn, authorization=auth)["deliveries"]
                self.assertEqual(legacy["filename"], "Legacy comic.cbz")
                self.assertIsNone(conn.execute("SELECT 1 FROM ebook_formats WHERE book_id = 5").fetchone())

                cbr = b"Rar!\x1a\x07\x01\x00example"
                conn.execute("INSERT INTO books (id, title) VALUES (6, 'RAR comic'), (7, 'Legacy RAR comic')")
                conn.execute("INSERT INTO ebook_formats VALUES (7, 'cbr', 'legacy.cbr', ?)", (cbr,))
                conn.commit()
                ebook_storage.upload_ebook(6, UploadFile(io.BytesIO(cbr), filename="comic.cbr"), conn)
                koreader.send_ebook(7, koreader.SendDevice(device_id=1), conn)

                self.assertEqual(koreader.poll(conn=conn, authorization=auth)["deliveries"], [])
                self.assertEqual(koreader.poll(cbz=True, conn=conn, authorization=auth)["deliveries"], [legacy])
                deliveries = koreader.poll(cbr=True, conn=conn, authorization=auth)["deliveries"]
                self.assertEqual([delivery["filename"] for delivery in deliveries],
                                 ["RAR comic.cbr", "Legacy RAR comic.cbr"])
                for delivery in deliveries:
                    with patch.object(koreader, "stream_ebook") as stream:
                        koreader.download(delivery["id"], conn, auth)
                    self.assertEqual(stream.call_args.args[2], "application/vnd.comicbook-rar")
                    with stream.call_args.args[0] as handle:
                        self.assertEqual(handle.read(), cbr)
