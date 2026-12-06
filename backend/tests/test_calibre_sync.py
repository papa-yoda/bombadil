import hashlib
import sqlite3
import tempfile
import unittest
from contextlib import closing
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from app import database
from app.services import calibre_sync as sync
from app.routers.calibre import queue_import
from app.routers.kosync import reindex_hashes


class CalibreSyncTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.folder = Path(directory)
        self.enterContext(patch.object(database, "DB_PATH", str(self.folder / "internal.db")))
        self.enterContext(patch.dict("os.environ", {"CALIBRE_LIBRARY_PATH": directory}))
        self.remote = self.enterContext(closing(sqlite3.connect(self.folder / "metadata.db")))
        self.remote.executescript("""
            CREATE TABLE books(id INTEGER PRIMARY KEY,title,author_sort,path,has_cover);
            CREATE TABLE data(book,name,format);
            CREATE TABLE books_ratings_link(book,rating);
            CREATE TABLE ratings(id,rating);
        """)
        database.init_db()
        self.conn = self.enterContext(closing(sqlite3.connect(database.DB_PATH)))
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("INSERT INTO integration_settings VALUES ('ebook-library',1,?)", (directory,))
        self.conn.commit()

    def add(self, i, fmt=None):
        self.remote.execute("INSERT INTO books VALUES (?,?, 'Author','',0)", (i,str(i)))
        self.remote.commit()
        if fmt:
            self.file(i, fmt)

    def file(self, i, fmt):
        (self.folder / f"{i}.{fmt.lower()}").write_bytes(b"fixture")
        self.remote.execute("INSERT INTO data VALUES (?,?,?)", (i,str(i),fmt))
        self.remote.commit()

    def titles(self):
        return [r[0] for r in self.conn.execute("SELECT title FROM books ORDER BY title")]

    def test_catalog_search_ranks_metadata_matches_and_returns_formats(self):
        self.add(1, "PDF")
        self.file(1, "EPUB")
        self.add(2)
        self.add(3, "MOBI")
        self.remote.executemany("UPDATE books SET title=?,author_sort=? WHERE id=?", [
            ("Dune", "Herbert, Fránk", 1),
            ("Dune Companion", "Herbert, Frank", 2),
            ("Unrelated Book", "Another Author", 3),
        ])
        self.remote.commit()

        rows = sync.calibre.search_calibre_books("dune frank herbert")
        self.assertEqual([(row["id"], row["formats"]) for row in rows], [(1, ["EPUB", "PDF"]), (2, [])])
        self.assertEqual(sync.calibre.search_calibre_books("that one book where there are seven people fighting"), [])
        self.assertEqual(len(sync.calibre.search_calibre_books("")), 3)

    def test_reindex_matches_uploaded_and_calibre_files_for_already_linked_book(self):
        self.add(1, "PDF")
        book = self.conn.execute("INSERT INTO books(title, calibre_id) VALUES ('Book', 1)").lastrowid
        self.conn.execute("INSERT INTO ebook_storage_settings(id, backend) VALUES (1, 'builtin')")
        sync.save(self.conn, book, "pdf", "original.pdf", BytesIO(b"uploaded bytes"))
        existing = hashlib.md5(b"fixture").hexdigest()
        new_documents = [hashlib.md5(value).hexdigest()
                         for value in (b"original.pdf", b"1.pdf", b"uploaded bytes")]
        self.conn.execute("INSERT INTO kosync_documents(document, book_id) VALUES (?,?)", (existing, book))
        self.conn.executemany("INSERT INTO kosync_documents(document) VALUES (?)",
                              [(document,) for document in new_documents])
        self.conn.commit()

        self.assertEqual(reindex_hashes(book, self.conn)["hashes_indexed"], len(new_documents))
        linked = dict(self.conn.execute("SELECT document, book_id FROM kosync_documents"))
        self.assertEqual(linked, dict.fromkeys([existing, *new_documents], book))

    def test_boundaries_recovery_and_manual(self):
        self.add(1,"PDF")
        sync.monitor(self.conn,str(self.folder),True)
        self.add(2)
        sync.tick(self.conn)
        self.assertEqual(self.titles(),[])
        self.file(2,"PDF")
        self.file(2,"FB2")
        (self.folder/"metadata.db").rename(self.folder/"offline")
        with self.assertRaises(sqlite3.Error):
            sync.tick(self.conn)
        (self.folder/"offline").rename(self.folder/"metadata.db")
        with closing(sqlite3.connect(database.DB_PATH)) as restarted:
            restarted.row_factory = sqlite3.Row
            sync.tick(restarted)
        self.assertEqual(self.titles(),["2"])
        self.assertEqual(self.conn.execute("SELECT count(*) FROM ebook_formats").fetchone()[0],2)
        sync.monitor(self.conn,str(self.folder),False)
        self.add(3,"PDF")
        sync.monitor(self.conn,str(self.folder),True)
        sync.tick(self.conn)
        self.assertEqual(self.titles(),["2"])
        queue_import([1],self.conn)
        queue_import(None,self.conn)
        sync.tick(self.conn)
        self.assertEqual(self.titles(),["1","2","3"])

    def test_upload_states_and_own_record(self):
        book = self.conn.execute("INSERT INTO books(title) VALUES ('original')").lastrowid
        self.conn.commit()
        sync.monitor(self.conn,str(self.folder),True)
        sync.save(self.conn,book,"pdf","original.pdf",BytesIO(b"pdf"))
        self.conn.execute("INSERT INTO calibre_uploads(book_id,fmt,library,filename,state) VALUES (?,'pdf',?,'original.pdf','pending')",(book,str(self.folder)))
        self.conn.commit()
        with patch.object(sync.calibre,"add_book_to_calibre",side_effect=RuntimeError("offline")):
            for expected in ["pending","pending","pending","failed"]:
                self.conn.execute("UPDATE calibre_uploads SET due=0")
                sync.tick(self.conn)
                self.assertEqual(self.conn.execute("SELECT state FROM calibre_uploads").fetchone()[0],expected)
        self.conn.execute("UPDATE calibre_uploads SET state='pending',due=0")
        self.add(7,"PDF")
        (self.folder / "7.pdf").write_bytes(b"pdf")
        with patch.object(sync.calibre,"add_book_to_calibre",return_value=7):
            sync.tick(self.conn)
        self.assertEqual(self.conn.execute("SELECT state FROM calibre_uploads").fetchone()[0],"success")
        self.assertEqual(self.titles(),["original"])

    def test_review_link_preserves_history_and_overlapping_requests(self):
        from app.routers.calibre import resolve_review
        book = self.conn.execute("INSERT INTO books(title,status,current_page) VALUES ('9','Reading',37)").lastrowid
        self.conn.commit()
        sync.monitor(self.conn,str(self.folder),True)
        self.add(9,"CBZ")
        queue_import([9],self.conn)
        sync.tick(self.conn)
        self.assertEqual(self.conn.execute("SELECT state FROM calibre_entries").fetchone()[0],"review")
        resolve_review(9,book,self.conn)
        queue_import(None,self.conn)
        sync.tick(self.conn)
        sync.tick(self.conn)
        self.assertEqual(self.titles(),["9"])
        self.assertEqual(tuple(self.conn.execute("SELECT status,current_page FROM books").fetchone()),("Reading",37))
        self.assertEqual(self.conn.execute("SELECT count(*) FROM calibre_import_formats").fetchone()[0],1)

    def test_deleted_remote_is_recreated_and_reused(self):
        book = self.conn.execute("INSERT INTO books(title,calibre_id) VALUES ('Missing',12)").lastrowid
        self.conn.execute("INSERT INTO calibre_entries VALUES (?,12,'copied',?,NULL)", (str(self.folder), book))
        for fmt in ("pdf","fb2"):
            sync.save(self.conn, book, fmt, "sample."+fmt, BytesIO(b"content"))
            self.conn.execute("INSERT INTO calibre_uploads(book_id,fmt,library,filename,state) VALUES (?,?,?,?,'pending')",
                              (book, fmt, str(self.folder), "sample."+fmt))
        def create(path, metadata):
            self.add(13, path.suffix[1:].upper())
            (self.folder / ("13" + path.suffix)).write_bytes(path.read_bytes())
            return 13
        def add_format(command, remote, filename):
            self.assertEqual(command, "add_format")
            path = Path(filename)
            self.file(int(remote), path.suffix[1:].upper())
            (self.folder / (remote + path.suffix)).write_bytes(path.read_bytes())
        with patch.object(sync.calibre,"add_book_to_calibre",side_effect=create) as added, patch.object(sync.calibre,"_run_calibredb",side_effect=add_format) as cli:
            sync.tick(self.conn)
        added.assert_called_once()
        self.assertEqual(cli.call_args.args[:2], ("add_format","13"))
        self.assertEqual(self.conn.execute("SELECT remote_id FROM calibre_entries").fetchall()[0][0],13)
        self.assertEqual([r[0] for r in self.conn.execute("SELECT state FROM calibre_uploads")],["success","success"])

    def test_upload_reports_calibre_rewrite_until_exact_copy_is_verified(self):
        self.add(1, "PDF")
        book = self.conn.execute("INSERT INTO books(title,calibre_id) VALUES ('Book',1)").lastrowid
        sync.save(self.conn, book, "pdf", "source.pdf", BytesIO(b"original"))
        self.conn.execute(
            "INSERT INTO calibre_uploads(book_id,fmt,library,filename,state) VALUES (?,'pdf',?,'source.pdf','pending')",
            (book, str(self.folder)),
        )
        with patch.object(sync.calibre, "_run_calibredb"):
            sync.tick(self.conn)
            state, detail = self.conn.execute("SELECT state,detail FROM calibre_uploads").fetchone()
            self.assertEqual(state, "pending")
            self.assertIn("exact copy", detail)
            (self.folder / "1.pdf").write_bytes(b"original")
            self.conn.execute("UPDATE calibre_uploads SET due=0")
            sync.tick(self.conn)
        self.assertEqual(tuple(self.conn.execute("SELECT state,detail FROM calibre_uploads").fetchone()),
                         ("success", None))

    def test_calibre_epub_conflict_preserves_existing_copy_and_blocks_delivery(self):
        from fastapi import HTTPException
        from app.routers.koreader import SendDevice, download, send_ebook

        self.add(1, "EPUB")
        original = self.folder / "1.epub"
        book = self.conn.execute("INSERT INTO books(title,calibre_id) VALUES ('Book',1)").lastrowid
        self.conn.execute("INSERT INTO ebook_storage_settings (id, backend) VALUES (1, 'builtin')")
        self.conn.execute("INSERT INTO calibre_entries VALUES (?,1,'manual',?,NULL)", (str(self.folder), book))
        with original.open("rb") as stream:
            sync.save(self.conn, book, "epub", "1.epub", stream, imported=True)
        self.conn.commit()

        original.write_bytes(b"changed")
        sync.tick(self.conn)
        self.assertIn("different EPUBs", self.conn.execute("SELECT detail FROM calibre_entries").fetchone()[0])
        self.assertEqual(sync.ebook_path(sync.stored_ebook(self.conn, book)).read_bytes(), b"fixture")
        with patch("app.routers.koreader._require_delivery"), patch("app.routers.koreader._device", return_value=1):
            with self.assertRaisesRegex(HTTPException, "different EPUBs"):
                send_ebook(book, SendDevice(device_id=1), self.conn)
            original.write_bytes(b"fixture")
            sync.tick(self.conn)
            self.assertEqual(send_ebook(book, SendDevice(device_id=1), self.conn), {"status": "queued"})
            delivery_id = self.conn.execute("SELECT id FROM koreader_deliveries").fetchone()[0]
            original.write_bytes(b"changed after queueing")
            with self.assertRaisesRegex(HTTPException, "different EPUBs"):
                download(delivery_id, self.conn, authorization=None)

    def test_older_queue_recovers_missing_token(self):
        self.conn.execute("ALTER TABLE calibre_uploads DROP COLUMN token")
        book = self.conn.execute("INSERT INTO books(title) VALUES ('Queued')").lastrowid
        self.conn.execute("""INSERT INTO calibre_uploads(book_id,fmt,library,filename,state,detail,attempts)
                             VALUES (?,'pdf',?,'queued.pdf','failed','No item with that key',4)""",
                          (book,str(self.folder)))
        self.conn.commit()
        database.init_db()
        state, token, attempts = self.conn.execute("SELECT state,token,attempts FROM calibre_uploads").fetchone()
        self.assertEqual((state,len(token),attempts), ("pending",32,0))

    def test_individual_and_bulk_retries(self):
        from app.routers.calibre import RetryAll, RetryUpload, retry_issues
        book = self.conn.execute("INSERT INTO books(title) VALUES ('Retry')").lastrowid
        for fmt, state in [('pdf','failed'), ('epub','pending'), ('fb2','success')]:
            self.conn.execute("""INSERT INTO calibre_uploads(book_id,fmt,library,filename,state,attempts,due,detail)
                                 VALUES (?,?,?,?,?,3,900,'offline')""", (book,fmt,str(self.folder),fmt,state))
        self.conn.execute("INSERT INTO calibre_entries VALUES (?,42,'review',NULL,'Retry')", (str(self.folder),))
        one = retry_issues(RetryUpload(kind="upload", book_id=book, fmt="pdf"), self.conn)
        self.assertEqual(one["queued"], 1)
        self.assertEqual(tuple(self.conn.execute("SELECT state,attempts,due,detail FROM calibre_uploads WHERE fmt='pdf'").fetchone()), ('pending',0,0,None))
        self.assertEqual(retry_issues(RetryAll(kind="all"), self.conn)["queued"], 2)
        self.assertEqual(retry_issues(RetryAll(kind="all"), self.conn)["queued"], 0)
        self.assertEqual(self.conn.execute("SELECT state FROM calibre_uploads WHERE fmt='fb2'").fetchone()[0], "success")

    def test_calibredb_runs_without_xvfb_run(self):
        executable = self.folder / "calibredb"
        executable.write_text('#!/bin/sh\nprintf "%s\\n" "$QT_QPA_PLATFORM" "$@"\n')
        executable.chmod(0o755)
        with patch.dict("os.environ", {"PATH": str(self.folder)}, clear=True):
            result = sync.calibre._run_calibredb("add_format", "13", "book.epub")
        self.assertEqual(
            result.stdout.splitlines(),
            ["offscreen", "add_format", "13", "book.epub", "--library-path", str(self.folder)],
        )

    def test_missing_calibre_command_reports_backend_dependency(self):
        with patch.dict("os.environ", {"PATH": str(self.folder)}):
            with self.assertRaisesRegex(RuntimeError, "Install Calibre on the Bombadil backend"):
                sync.calibre._run_calibredb("list")

    def test_library_selection_requires_writable_database_and_folder(self):
        import os
        from fastapi import HTTPException
        from app.routers.integrations import IntegrationUpdate, check_integration, save_integration

        selection = IntegrationUpdate(folder=str(self.folder), enabled=True)
        for readonly in (self.folder, self.folder / "metadata.db"):
            with self.subTest(readonly=readonly), patch("app.services.integrations.os.access") as access:
                access.side_effect = lambda path, mode: path != readonly or not mode & os.W_OK
                self.assertEqual(check_integration(selection, self.conn), {"readable": True, "writable": False})
                with self.assertRaisesRegex(HTTPException, "needs write access"):
                    save_integration(selection, self.conn)
        self.assertTrue(save_integration(selection, self.conn)["configured"])

    def test_bulk_import_candidates_exclude_current_library_imports_and_queue(self):
        from app.routers.calibre import import_candidates

        for remote_id in (1, 2, 3):
            self.add(remote_id, "PDF")
        folder = str(self.folder)
        self.conn.executemany(
            "INSERT INTO calibre_entries VALUES (?,?,?,NULL,NULL)",
            [(folder, 1, "copied"), (folder, 2, "manual"), ("/other", 3, "copied")],
        )
        self.assertEqual([book["id"] for book in import_candidates(self.conn)], [3])
        self.assertEqual(queue_import([3, 3], self.conn)["queued"], 1)
        self.assertEqual(import_candidates(self.conn), [])
