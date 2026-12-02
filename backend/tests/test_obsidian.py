import hashlib
import sqlite3
import tempfile
import time
from contextlib import closing, contextmanager
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import database
from app.main import app
from app.services import obsidian
from app.services.koreader import digest
from app.services.koreader_highlights import store_highlight


class ObsidianTest(unittest.TestCase):
    def eventually(self, check):
        deadline = time.monotonic() + 5
        while not check() and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(check())

    @contextmanager
    def export_client(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vault = root / "vault"
            vault.mkdir()
            with (
                patch.object(database, "DB_PATH", str(root / "library.db")),
                patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": str(vault)}),
                TestClient(app) as client,
            ):
                yield client, vault

    def test_book_metadata_moves_notes_and_updates_reader_manifest(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Original", "author": "Old Author"}).raise_for_status().json()
            book_url = f"/api/books/{book['id']}"
            quote = client.post(f"{book_url}/highlights", json={"quote": "A quote", "note": "A comment"})
            highlight_url = f"{book_url}/highlights/{quote.raise_for_status().json()['id']}"
            with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                conn.execute("INSERT INTO koreader_devices (name, token_digest, last_seen) VALUES ('Reader', ?, 0)",
                             (digest("reader"),))
            reader = {"Authorization": "Bearer reader"}
            manifest_url = "/api/koreader/notes"
            client.put("/api/obsidian/settings", json={
                "enabled": True, "filename_template": str(vault / "{author}/{title}.md"),
                "headings": ["year_published"],
            }).raise_for_status()

            old = vault / "Old Author/Original.md"
            old.write_text("Personal introduction.\n" + old.read_text() + "Personal ending.\n")
            client.patch(book_url, json={"author": "New Author", "title": "Revised", "year_published": 2024}).raise_for_status()
            moved = vault / "New Author/Revised.md"
            self.eventually(lambda: moved.is_file() and obsidian.START not in old.read_text())
            self.assertEqual(old.read_text(), "Personal introduction.\nPersonal ending.\n")
            self.assertIn("## 2024\n", moved.read_text())
            self.assertIn("> A comment", moved.read_text())
            entry, = client.get(manifest_url, headers=reader).raise_for_status().json()["notes"]
            self.assertEqual(entry["path"], "New Author/Revised.md")
            old_id = obsidian.key("Old Author/Original.md")
            self.assertEqual(client.get(f"{manifest_url}/{old_id}", headers=reader).status_code, 404)

            client.put(highlight_url, json={"quote": "A quote", "note": None}).raise_for_status()
            self.eventually(lambda: "A comment" not in moved.read_text())
            self.assertIn("> A quote", moved.read_text())
            client.delete(highlight_url).raise_for_status()
            self.eventually(lambda: not moved.parent.exists())
            self.assertTrue(vault.is_dir())
            self.assertEqual(client.get(manifest_url, headers=reader).raise_for_status().json()["notes"], [])

    def test_metadata_from_bulk_enrichment_and_reading_status(self):
        with self.export_client() as (client, vault):
            title = "Reading a Novel"
            book = client.post("/api/books", json={"title": title}).raise_for_status().json()["id"]
            book_url = f"/api/books/{book}"
            client.post(f"{book_url}/highlights", json={"quote": "A quote"}).raise_for_status()
            client.put("/api/obsidian/settings", json={
                "enabled": True, "filename_template": str(vault / "{author}/{date_started}/{date_finished}.md"),
                "headings": ["year_published"],
            }).raise_for_status()
            original = vault / "Unknown author/Unknown start date/Unknown finish date.md"
            with patch("app.routers.books.get_best_match", return_value={"author": "An Author", "year": 2024}):
                result = client.post("/api/books/bulk", json={"books": [{"title": title}]}).raise_for_status().json()
            self.assertEqual(result["updated"], 1)
            enriched = vault / "An Author/Unknown start date/Unknown finish date.md"
            self.eventually(lambda: enriched.is_file() and not original.parent.parent.exists())
            self.assertIn("## 2024\n", enriched.read_text())

            started = client.patch(f"{book_url}/status", json={"status": "Reading"}).raise_for_status().json()["date_started"]
            reading = vault / "An Author" / started / "Unknown finish date.md"
            self.eventually(lambda: reading.is_file() and not enriched.exists())

            document = "a" * 32
            with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                conn.execute("INSERT INTO koreader_settings (id, activity_window_minutes) VALUES (1, 0)")
                conn.execute("INSERT INTO kosync_documents (document, book_id) VALUES (?, ?)", (document, book))
            client.post("/api/kosync/users/create", json={"username": "reader", "password": "key"}).raise_for_status()
            for percentage in (0.5, 1):
                client.put("/api/kosync/syncs/progress", headers={"x-auth-user": "reader", "x-auth-key": "key"}, json={
                    "document": document, "percentage": percentage, "progress": str(percentage),
                }).raise_for_status()
            finished = client.get(book_url).raise_for_status().json()["date_finished"]
            complete = vault / "An Author" / started / f"{finished}.md"
            self.eventually(lambda: complete.is_file() and not reading.exists())
            self.assertIn("> A quote", complete.read_text())

    def test_manual_metadata_moves_and_book_deletions_in_shared_notes(self):
        with self.export_client() as (client, vault):
            def add_book(title, quote):
                book = client.post("/api/books", json={"title": title, "author": "Author"}).raise_for_status().json()
                url = f"/api/books/{book['id']}"
                client.post(f"{url}/highlights", json={"quote": quote}).raise_for_status()
                return url

            first = add_book("First book", "First quote")
            second = add_book("Second book", "Second quote")
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "automated": False, "filename_template": str(vault / "{author}.md"),
            }).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            shared, moved = vault / "Author.md", vault / "New Author.md"
            previous = shared.read_text()
            client.patch(first, json={"author": "New Author"}).raise_for_status()
            with closing(database.get_db()) as connections:
                obsidian.reconcile(next(connections), automatic=True)
            self.assertEqual(shared.read_text(), previous)
            self.assertFalse(moved.exists())
            client.post(f"{settings_url}/sync").raise_for_status()
            self.assertNotIn("First quote", shared.read_text())
            self.assertIn("Second quote", shared.read_text())
            self.assertIn("First quote", moved.read_text())

            client.patch(first, json={"author": "Author"}).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            self.assertIn("First quote", shared.read_text())
            self.assertFalse(moved.exists())
            config = client.get(settings_url).raise_for_status().json()["config"]
            client.put(settings_url, json={**config, "automated": True}).raise_for_status()
            client.delete(first).raise_for_status()
            self.eventually(lambda: "First quote" not in shared.read_text())
            self.assertIn("Second quote", shared.read_text())
            client.delete(second).raise_for_status()
            self.eventually(lambda: not shared.exists())

    def test_blocked_metadata_move_preserves_source_until_retry(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "A Source"}).raise_for_status().json()["id"]
            book_url = f"/api/books/{book}"
            client.post(f"{book_url}/highlights", json={"quote": "A quote"}).raise_for_status()
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "filename_template": str(vault / "{title}/Note.md"),
            }).raise_for_status()
            source, target = vault / "A Source/Note.md", vault / "Z Destination/Note.md"
            previous = source.read_bytes()
            target.parent.mkdir()
            target.write_text("Unrelated vault note.\n")
            client.patch(book_url, json={"title": "Z Destination"}).raise_for_status()
            self.eventually(lambda: bool(client.get(settings_url).raise_for_status().json()["errors"]))
            self.assertEqual(source.read_bytes(), previous)
            self.assertEqual(target.read_text(), "Unrelated vault note.\n")

            target.unlink()
            status = client.post(f"{settings_url}/sync").raise_for_status().json()
            self.assertEqual(status["errors"], [])
            self.assertFalse(source.parent.exists())
            self.assertIn("> A quote", target.read_text())

    def test_retiring_missing_note_prunes_empty_parents_until_hidden_entry(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Novel", "author": "Author"}).raise_for_status().json()["id"]
            book_url = f"/api/books/{book}"
            client.post(f"{book_url}/highlights", json={"quote": "A quote"}).raise_for_status()
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "automated": False,
                "filename_template": str(vault / "{author}/Reading/{title}/Note.md"),
            }).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            note = vault / "Author/Reading/Novel/Note.md"
            note.unlink()
            note.parent.rmdir()
            hidden = vault / "Author/.keep"
            hidden.touch()
            unrelated = vault / "Unrelated"
            unrelated.mkdir()

            client.delete(book_url).raise_for_status()
            status = client.post(f"{settings_url}/sync").raise_for_status().json()
            self.assertEqual(status["errors"], [])
            self.assertFalse((vault / "Author/Reading").exists())
            self.assertTrue(hidden.is_file())
            self.assertTrue(unrelated.is_dir())

    def test_retirement_does_not_follow_symlinked_folders(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Novel"}).raise_for_status().json()["id"]
            book_url = f"/api/books/{book}"
            client.post(f"{book_url}/highlights", json={"quote": "A quote"}).raise_for_status()
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "automated": False,
                "filename_template": str(vault / "{title}/Reading/Note.md"),
            }).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            folder = vault / "Novel"
            target = folder.rename(vault.parent / "Moved outside vault")
            folder.symlink_to(target, target_is_directory=True)
            outside = target / "Reading/Note.md"
            previous = outside.read_bytes()

            client.delete(book_url).raise_for_status()
            status = client.post(f"{settings_url}/sync").raise_for_status().json()
            self.assertTrue(status["errors"])
            self.assertTrue(folder.is_symlink())
            self.assertEqual(outside.read_bytes(), previous)

    def test_grouping_and_reader_mirror(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vault = root / "vault"
            vault.mkdir()
            db = str(root / "library.db")
            with (
                patch.object(database, "DB_PATH", db),
                patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": str(vault)}),
                TestClient(app) as client,
            ):
                url = "/api/obsidian/settings"
                config = client.get(url).json()["config"]
                self.assertFalse(config["enabled"])
                self.assertEqual(config["filename_template"], "")
                first, second = [
                    client.post("/api/books", json={"title": title, "author": "Ursula K. Le Guin"}).json()["id"]
                    for title in ("The Dispossessed", "A Wizard of Earthsea")
                ]
                client.post(f"/api/books/{first}/highlights", json={"quote": "A manual quote"}).raise_for_status()
                with closing(sqlite3.connect(db)) as conn, conn:
                    conn.execute("UPDATE highlights SET created_at = '2026-11-28 11:00:00'")
                    annotation = {"pos0": "first", "text": "A reader highlight", "datetime": "2026-11-29 10:00:00"}
                    store_highlight(conn, second, annotation)
                    conn.execute("UPDATE highlights SET highlighted_at = NULL WHERE source = 'koreader'")
                    store_highlight(conn, second, annotation)  # Unchanged annotations can backfill the timestamp.
                    store_highlight(conn, second, {"pos0": "second", "text": "An older highlight"})
                    conn.execute("INSERT INTO koreader_devices (name, token_digest, last_seen) VALUES (?, ?, 0)",
                                 ("Reader", digest("test-reader")))
                reader = {"Authorization": "Bearer test-reader"}
                config.update(enabled=True, filename_template=str(vault / "Notes/{author}.md"),
                              headings=["highlight_date", "title"])
                invalid = client.post(f"{url}/validate", json={**config, "filename_template": "Notes/{title}.md"})
                self.assertEqual(invalid.status_code, 422)
                client.post(f"{url}/validate", json=config).raise_for_status()
                self.assertEqual(client.put(url, json=config).raise_for_status().json()["errors"], [])
                note = vault / "Notes/Ursula K. Le Guin.md"
                self.assertEqual(list(vault.rglob("*.md")), [note])
                outline = note.read_text()
                self.assertIn("## 2026-11-28\n\n### The Dispossessed", outline)
                self.assertIn("## 2026-11-29\n\n### A Wizard of Earthsea", outline)
                self.assertIn("## Unknown highlight date", outline)
                self.assertIn("> A manual quote", outline)
                self.assertIn("> A reader highlight", outline)

                note.write_text("My introduction.\n\n" + outline + "\nPersonal Obsidian text.\n")
                manifest_url = "/api/koreader/notes"
                self.assertEqual(client.get(manifest_url).status_code, 401)
                manifest = client.get(manifest_url, headers=reader).raise_for_status().json()
                entry, = manifest["notes"]
                self.assertEqual(entry["path"], note.name)
                download = client.get(f"{manifest_url}/{entry['id']}", headers=reader).raise_for_status()
                self.assertEqual(download.content, note.read_bytes())
                self.assertEqual(entry["sha256"], hashlib.sha256(download.content).hexdigest())
                self.assertEqual(client.get(f"{manifest_url}/unknown", headers=reader).status_code, 404)

                config["headings"].reverse()
                self.assertEqual(client.put(url, json=config).raise_for_status().json()["errors"], [])
                revised = note.read_text()
                self.assertIn("## The Dispossessed\n\n### 2026-11-28", revised)
                self.assertTrue(revised.startswith("My introduction.\n"))
                self.assertTrue(revised.endswith("Personal Obsidian text.\n"))
                before = note.stat().st_mtime_ns
                client.post(f"{url}/sync").raise_for_status()
                self.assertEqual(note.stat().st_mtime_ns, before)

                config.update(filename_template=str(vault / "Notes/{author}/{title}.md"))
                self.assertEqual(client.put(url, json=config).raise_for_status().json()["errors"], [])
                self.assertEqual(note.read_text(), "My introduction.\n\n\nPersonal Obsidian text.\n")
                self.assertEqual(len(client.get(manifest_url, headers=reader).json()["notes"]), 2)

                vault.rename(root / "offline")
                vault.touch()
                self.assertTrue(client.post(f"{url}/sync").json()["errors"])
                self.assertEqual(client.get(manifest_url, headers=reader).status_code, 503)
                vault.unlink()
                (root / "offline").rename(vault)
                self.assertEqual(client.post(f"{url}/sync").json()["errors"], [])
                self.assertEqual(len(client.get(manifest_url, headers=reader).json()["notes"]), 2)

    def test_collisions_and_unrelated_notes(self):
        with tempfile.TemporaryDirectory() as directory:
            vault = Path(directory)
            with (
                patch.object(database, "DB_PATH", str(vault / "library.db")),
                patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": directory}),
                TestClient(app) as client,
            ):
                for title in ("Same title", "Same title", "Preexisting"):
                    book = client.post("/api/books", json={"title": title}).raise_for_status().json()["id"]
                    client.post(f"/api/books/{book}/highlights", json={"quote": "Quote"}).raise_for_status()
                export = vault / "Notes/Unknown author"
                export.mkdir(parents=True)
                existing = export / "Preexisting.md"
                existing.write_text("Unrelated")
                url = "/api/obsidian/settings"
                config = {"enabled": True, "filename_template": str(vault / "Notes/{author}/{title}.md")}
                self.assertEqual(client.put(url, json=config).status_code, 422)
                self.assertEqual(existing.read_text(), "Unrelated")
                self.assertFalse(client.get(url).json()["config"]["enabled"])
                existing.unlink()
                client.put(url, json=config).raise_for_status()
                self.assertEqual(len(list(export.glob("Same title (*).md"))), 2)
                self.assertTrue(existing.is_file())
                existing.write_text("Damaged marker\n" + existing.read_text().replace("highlights:end", "end"))
                self.assertTrue(client.post(f"{url}/sync").json()["errors"])
                self.assertTrue(existing.read_text().startswith("Damaged marker"))

    def test_empty_library_and_permission_recheck(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "link").symlink_to(root)
            (root / "occupied.md").touch()
            with (
                patch.object(database, "DB_PATH", str(root / "library.db")),
                patch.dict("os.environ", {"EBOOK_LIBRARY_ROOTS": directory}),
                TestClient(app) as client,
            ):
                url = "/api/obsidian/settings"
                config = {"enabled": True, "filename_template": str(root / "missing/{author}/{title}.md")}
                for path in ("../a.md", "/elsewhere/{title}.md", "relative.md", str(root / "missing.txt"),
                             *(str(root / name) for name in ["{bad}.md", "{title.md", "{{title}}.md",
                               ".git/{title}.md", "../a.md", "link/a.md", "occupied.md"])):
                    with self.subTest(path=path):
                        self.assertEqual(client.put(url, json={**config, "filename_template": path}).status_code, 422)
                self.assertIs(client.post(url + "/validate", json=config).json(), True)
                client.put(url, json=config).raise_for_status()
                self.assertFalse((root / "missing").exists())
                saved = client.get(url).json()["config"]
                config["filename_template"] = str(root / "another/{author}.md")
                client.post(url + "/validate", json=config).raise_for_status()
                with patch("os.access", return_value=False):
                    self.assertEqual(client.put(url, json=config).status_code, 422)
                self.assertEqual(client.get(url).json()["config"], saved)
                self.assertFalse((root / "another").exists())

    def test_committed_highlights_and_manual_sync(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vault = root / "vault"
            vault.mkdir()
            with (
                patch.object(database, "DB_PATH", str(root / "library.db")),
                patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": str(vault)}),
                TestClient(app) as client,
            ):
                url = "/api/obsidian/settings"
                book = client.post("/api/books", json={"title": "Novel"}).json()["id"]
                quotes = f"/api/books/{book}/highlights"
                document = "a" * 32
                headers = {"Authorization": "Bearer reader"}
                with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                    conn.execute("INSERT INTO kosync_documents (document, book_id) VALUES (?, ?)", (document, book))
                    conn.execute("INSERT INTO koreader_devices (name, token_digest, last_seen, highlight_uploads) "
                                 "VALUES ('Reader', ?, 0, 1)", (digest("reader"),))

                def upload(text):
                    client.post("/api/koreader/highlights", headers=headers, json={
                        "document": document, "annotations": [{"pos0": "one", "text": text}],
                    }).raise_for_status()

                config = {"enabled": True, "filename_template": str(vault / "{title}.md")}
                self.assertTrue(client.put(url, json=config).json()["config"]["automated"])
                note = vault / "Novel.md"
                upload("Reader one")
                self.eventually(lambda: note.exists() and "Reader one" in note.read_text())
                item = client.post(quotes, json={"quote": "Manual one"}).json()["id"]
                self.eventually(lambda: "Manual one" in note.read_text())
                client.put(f"{quotes}/{item}", json={"quote": "Manual two"}).raise_for_status()
                self.eventually(lambda: "Manual two" in note.read_text())
                client.delete(f"{quotes}/{item}").raise_for_status()
                self.eventually(lambda: "Manual two" not in note.read_text())

                stamp = client.get(url).json()["synced_at"]
                config["automated"] = False
                self.assertEqual(client.put(url, json=config).json()["synced_at"], stamp)
                previous = note.read_bytes()
                upload("Reader two")
                client.post(quotes, json={"quote": "Manual three"}).raise_for_status()
                with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                    conn.row_factory = sqlite3.Row
                    obsidian.reconcile(conn, automatic=True)
                self.assertEqual(note.read_bytes(), previous)
                self.assertEqual(len(client.get("/api/koreader/notes", headers=headers).json()["notes"]), 1)
                client.post(url + "/sync").raise_for_status()
                self.assertIn("Reader two", note.read_text())
                self.assertIn("Manual three", note.read_text())
                config["automated"] = True
                client.put(url, json=config).raise_for_status()
                offline = root / "offline"
                vault.rename(offline)
                vault.touch()
                with patch("app.routers.obsidian.RETRY_SECONDS", 0.2):
                    upload("Offline upload")
                    self.eventually(lambda: bool(client.get(url).json()["errors"]))
                    self.assertIn("Offline upload", [row["quote"] for row in client.get(quotes).json()])
                    vault.unlink()
                    offline.rename(vault)
                    self.eventually(lambda: "Offline upload" in note.read_text())
