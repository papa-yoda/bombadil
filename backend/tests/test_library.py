from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from fastapi.testclient import TestClient

from app import database
from app.main import app


class LibraryTest(unittest.TestCase):
    def test_book_ebook_and_highlight_persist_after_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "reading_tracker.db"
            ebook = BytesIO()
            with ZipFile(ebook, "w") as archive:
                archive.writestr("mimetype", "application/epub+zip")
            content = ebook.getvalue()
            with (
                patch.object(database, "DB_PATH", str(path)),
                patch.dict("os.environ", {"CALIBRE_LIBRARY_PATH": directory}),
            ):
                with TestClient(app) as client:
                    self.assertEqual(client.get("/api/health").json(), {"status": "ok"})
                    response = client.post("/api/books", json={"title": "A sample book"})
                    self.assertLess(response.status_code, 300, response.text)
                    book_id = response.json()["id"]
                    response = client.post(
                        f"/api/books/{book_id}/upload",
                        files={"file": ("sample.epub", content, "application/epub+zip")},
                    )
                    self.assertEqual(response.status_code, 200, response.text)
                    highlights_url = f"/api/books/{book_id}/highlights"
                    response = client.post(highlights_url, json={"quote": "Example quote"})
                    self.assertEqual(response.status_code, 201, response.text)

                with TestClient(app) as client:
                    self.assertEqual(client.get(f"/api/books/{book_id}").json()["title"], "A sample book")
                    self.assertEqual(client.get(highlights_url).json()[0]["quote"], "Example quote")
                    self.assertEqual(client.get(f"/api/books/{book_id}/ebook").content, content)

    def test_positioned_status_change_preserves_queue_order(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            database, "DB_PATH", str(Path(directory) / "queue.sqlite")
        ), TestClient(app) as client:
            a, b, c = (
                client.post("/api/books", json={"title": title, "status": status}).json()["id"]
                for title, status in (("A", "Up Next"), ("B", "Up Next"), ("C", "Paused"))
            )
            status_url = f"/api/books/{c}/status"

            def queue():
                books = client.get("/api/books").json()["books"]
                return [
                    book["id"] for book in sorted(books, key=lambda book: book["sort_order"])
                    if book["status"] == "Up Next"
                ]

            for position, expected in ((1, [a, c, b]), (0, [c, a, b]), (2, [a, b, c])):
                with self.subTest(position=position):
                    response = client.patch(status_url, json={"status": "Up Next", "up_next_position": position})
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(queue(), expected)
                    self.assertEqual(client.patch(status_url, json={"status": "Paused"}).status_code, 200)

            response = client.patch(status_url, json={"status": "Up Next", "up_next_position": 3})
            self.assertEqual(response.status_code, 409)
            self.assertEqual(queue(), [a, b])

            self.assertEqual(client.patch(status_url, json={"status": "Up Next"}).status_code, 200)
            self.assertEqual(queue(), [a, b, c])
            response = client.patch("/api/books/reorder", json={"book_ids": [b, c, a]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(queue(), [b, c, a])
