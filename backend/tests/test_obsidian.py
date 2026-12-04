import hashlib
import json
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

    def test_stable_ids_survive_format_changes_and_resync(self):
        with tempfile.TemporaryDirectory() as directory, closing(sqlite3.connect(":memory:")) as conn:
            vault = Path(directory)
            conn.row_factory = sqlite3.Row
            conn.executescript(database.SCHEMA_PATH.read_text())
            conn.execute("INSERT INTO books (title, author) VALUES ('Book', 'Author')")
            conn.execute(
                "INSERT INTO highlights (book_id, quote, source, location, note) VALUES "
                "(1, 'First', 'manual', 'Preface · Page 10', 'My annotation'), (1, 'Second', 'manual', NULL, NULL)"
            )
            config = obsidian.ExportSettings(enabled=True, root_folder=directory)
            conn.execute("INSERT INTO obsidian_settings (id, config) VALUES (1, ?)", (config.model_dump_json(),))
            with patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": directory}):
                self.check_stable_export_formats(conn, vault, config)

    def check_stable_export_formats(self, conn, vault, config):
        obsidian.reconcile(conn)
        note = vault / "Author/Book.md"
        personal_text = "“A personal quotation”\n\nPersonal text.\n"
        note.write_text(
            "# Book\n\nBy Author\n\n"
            "> “First”\n> \t— *Preface* · Page 10\n>\n> - Note: My annotation\n\n^old-id\n\n"
            "> “Second”\n\n" + personal_text
        )
        previous = {}
        for block_format in ("obsidian", "logseq", None, "logseq", "obsidian"):
            config.add_stable_id = block_format is not None
            config.stable_id_format = block_format or "obsidian"
            conn.execute("UPDATE obsidian_settings SET config = ?", (config.model_dump_json(),))
            obsidian.reconcile(conn)
            self.assertEqual(json.loads(conn.execute("SELECT errors FROM obsidian_settings").fetchone()[0]), [])
            content = note.read_text()
            self.assertEqual(content.count("“First”"), 1)
            self.assertEqual(content.count("“Second”"), 1)
            self.assertTrue(content.endswith(personal_text))
            self.assertNotIn("^old-id", content)
            self.assertEqual(content.count("  id:: "), 2 if block_format == "logseq" else 0)
            self.assertEqual(content.count("^highlight-"), 2 if block_format == "obsidian" else 0)
            if block_format == "obsidian":
                self.assertIn(
                    "\n“First”\n\t— *Preface* · Page 10\n^highlight-1\n\n- Note: My annotation\n\n", content,
                )
                self.assertIn("\n“Second”\n^highlight-2\n\n", content)
            if block_format in previous:
                self.assertEqual(content, previous[block_format])
            previous[block_format] = content
            obsidian.reconcile(conn)
            self.assertEqual(note.read_text(), content)

    def test_book_metadata_keeps_path_and_reader_manifest(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Original", "author": "Old Author"}).raise_for_status().json()
            book_url = f"/api/books/{book['id']}"
            quote = client.post(f"{book_url}/highlights", json={
                "quote": "A quote\non two lines", "note": "A comment",
                "location": "Chapter 3 · Page 57", "source_url": "https://example.org/book",
            })
            highlight_id = quote.raise_for_status().json()["id"]
            highlight_url = f"{book_url}/highlights/{highlight_id}"
            with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                conn.execute("INSERT INTO koreader_devices (name, token_digest, last_seen) VALUES ('Reader', ?, 0)",
                             (digest("reader"),))
            reader = {"Authorization": "Bearer reader"}
            manifest_url = "/api/koreader/notes"
            client.put("/api/obsidian/settings", json={
                "enabled": True, "root_folder": str(vault),
            }).raise_for_status()
            note = vault / "Old Author/Original.md"
            content = note.read_text()
            self.assertEqual(
                content,
                "# Original\n\nBy Old Author\n\n"
                "“A quote on two lines”\n\t— *Chapter 3* · Page 57\n\n"
                "- Note: A comment\n- Source: https://example.org/book\n\n"
                f"{obsidian.PLAIN_END}\n\n",
            )
            note.write_text("Personal introduction.\n" + note.read_text() + "Personal ending.\n")
            original_entry, = client.get(manifest_url, headers=reader).raise_for_status().json()["notes"]

            client.patch(book_url, json={"author": "New Author", "title": "Revised", "year_published": 2024}).raise_for_status()
            self.eventually(lambda: "# Revised" in note.read_text())
            content = note.read_text()
            self.assertIn("By New Author", content)
            self.assertIn("\n“A quote on two lines”\n\t— *Chapter 3* · Page 57\n", content)
            self.assertTrue(content.startswith("Personal introduction.\n"))
            self.assertTrue(content.endswith("Personal ending.\n"))
            self.assertFalse((vault / "New Author").exists())
            entry, = client.get(manifest_url, headers=reader).raise_for_status().json()["notes"]
            self.assertEqual(entry["path"], "Old Author/Original.md")
            self.assertEqual(entry["id"], original_entry["id"])
            download = client.get(f"{manifest_url}/{entry['id']}", headers=reader).raise_for_status()
            self.assertEqual(download.content, note.read_bytes())
            self.assertEqual(entry["sha256"], hashlib.sha256(download.content).hexdigest())

            client.put(highlight_url, json={"quote": "Edited quote", "note": None}).raise_for_status()
            self.eventually(lambda: "“Edited quote”" in note.read_text())
            self.assertIn("\n“Edited quote”\n\n", note.read_text())
            client.delete(highlight_url).raise_for_status()
            self.eventually(lambda: "Edited quote" not in note.read_text())
            self.assertEqual(client.get(manifest_url, headers=reader).raise_for_status().json()["notes"], [])
            client.post(f"{book_url}/highlights", json={"quote": "A new quote"}).raise_for_status()
            self.eventually(lambda: "“A new quote”" in note.read_text())
            self.assertIn("Personal ending.", note.read_text())

    def test_sync_removes_legacy_highlight_headings(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Novel", "author": "Author"}).raise_for_status().json()
            highlights_url = f"/api/books/{book['id']}/highlights"
            quotes = ("First quote", "Second quote")
            for quote in quotes:
                client.post(highlights_url, json={"quote": quote}).raise_for_status()
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "automated": False, "root_folder": str(vault),
            }).raise_for_status()
            sync_url = f"{settings_url}/sync"
            self.assertEqual(client.post(sync_url).raise_for_status().json()["errors"], [])

            note = vault / "Author/Novel.md"
            content = note.read_text()
            legacy_blocks = "".join(
                f"## highlight-{index}\n\n- “{quote}” — Author, *Novel*\n  id:: legacy-{index}\n\n"
                for index, quote in enumerate(quotes)
            )
            legacy_content = f"{obsidian.START}\n# Novel\n\nBy Author\n\n{legacy_blocks}{obsidian.END}\n"
            note.write_text(f"Personal introduction.\n{legacy_content}Personal ending.\n")

            self.assertEqual(client.post(sync_url).raise_for_status().json()["errors"], [])
            self.assertEqual(note.read_text(), f"Personal introduction.\n{content}Personal ending.\n")

    def test_bulk_enrichment_updates_note_in_place(self):
        with self.export_client() as (client, vault):
            title = "Reading a Novel"
            book = client.post("/api/books", json={"title": title}).raise_for_status().json()["id"]
            client.post(f"/api/books/{book}/highlights", json={"quote": "A quote"}).raise_for_status()
            client.put("/api/obsidian/settings", json={
                "enabled": True, "root_folder": str(vault),
            }).raise_for_status()
            original = vault / "Unknown author/Reading a Novel.md"
            with patch("app.routers.books.get_best_match", return_value={"author": "An Author", "year": 2024}):
                result = client.post("/api/books/bulk", json={"books": [{"title": title}]}).raise_for_status().json()
            self.assertEqual(result["updated"], 1)
            self.eventually(lambda: "By An Author" in original.read_text())
            self.assertFalse((vault / "An Author").exists())

    def test_legacy_grouped_notes_migrate_after_successful_write(self):
        with self.export_client() as (client, vault):
            for title in ("First book", "Second book"):
                book = client.post("/api/books", json={"title": title, "author": "Author"}).raise_for_status().json()["id"]
                client.post(f"/api/books/{book}/highlights", json={"quote": f"Quote from {title}"}).raise_for_status()

            source = vault / "Notes" / "Author.md"
            source.parent.mkdir()
            original = "Introduction\n" + obsidian.START + "\n> Legacy quotes\n" + obsidian.END + "\nEnding\n"
            source.write_text(original)
            legacy = {"enabled": True, "automated": False, "filename_template": str(source.parent / "{author}.md"),
                      "headings": ["title"], "synced_folder": str(source.parent)}
            with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
                conn.execute("INSERT INTO obsidian_settings (id, config) VALUES (1, ?)", (json.dumps(legacy),))
                conn.execute("INSERT INTO obsidian_notes (vault, path) VALUES (?, ?)", (str(source.parent), source.name))
            database.init_db()

            settings = "/api/obsidian/settings"
            config = client.get(settings).raise_for_status().json()["config"]
            migrated_config = {"enabled": True, "automated": False, "root_folder": str(source.parent)}
            self.assertEqual(config, {**migrated_config, "add_stable_id": False, "stable_id_format": "obsidian"})
            with closing(database.get_db()) as connections:
                stored = obsidian.stored_config(next(connections))
                self.assertEqual(stored, {**migrated_config, "synced_folder": str(source.parent)})

            target = source.parent / "Author/Second book.md"
            target.parent.mkdir()
            target.write_text("Unrelated vault note.\n")
            partial = client.post(f"{settings}/sync").raise_for_status().json()
            self.assertTrue(partial["synced_at"])
            self.assertTrue(partial["errors"])
            self.assertEqual(partial["successful_paths"], ["Author/First book.md"])
            self.assertEqual(client.get(settings).raise_for_status().json(), partial)
            self.assertEqual(source.read_text(), original)
            self.assertEqual(target.read_text(), "Unrelated vault note.\n")

            target.unlink()
            completed = client.post(f"{settings}/sync").raise_for_status().json()
            self.assertEqual(completed["errors"], [])
            self.assertEqual(completed["successful_paths"], ["Author/First book.md", "Author/Second book.md"])
            self.assertEqual(source.read_text(), "Introduction\nEnding\n")
            self.assertIn("“Quote from First book”", (target.parent / "First book.md").read_text())
            self.assertIn("“Quote from Second book”", target.read_text())
            mtime = target.stat().st_mtime_ns
            unchanged = client.post(f"{settings}/sync").raise_for_status().json()
            self.assertEqual(unchanged["errors"], [])
            self.assertEqual(unchanged["successful_paths"], completed["successful_paths"])
            self.assertEqual(target.stat().st_mtime_ns, mtime)

    def test_retiring_missing_note_preserves_directory_with_hidden_file(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Novel", "author": "Author"}).raise_for_status().json()["id"]
            book_url = f"/api/books/{book}"
            client.post(f"{book_url}/highlights", json={"quote": "A quote"}).raise_for_status()
            settings_url = "/api/obsidian/settings"
            client.put(settings_url, json={
                "enabled": True, "automated": False,
                "root_folder": str(vault),
            }).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            note = vault / "Author/Novel.md"
            note.unlink()
            hidden = vault / "Author/.keep"
            hidden.touch()
            unrelated = vault / "Unrelated"
            unrelated.mkdir()

            client.delete(book_url).raise_for_status()
            status = client.post(f"{settings_url}/sync").raise_for_status().json()
            self.assertEqual(status["errors"], [])
            self.assertFalse(note.exists())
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
                "root_folder": str(vault),
            }).raise_for_status()
            client.post(f"{settings_url}/sync").raise_for_status()
            folder = vault / "Unknown author"
            target = folder.rename(vault.parent / "Moved outside vault")
            folder.symlink_to(target, target_is_directory=True)
            outside = target / "Novel.md"
            previous = outside.read_bytes()

            client.delete(book_url).raise_for_status()
            status = client.post(f"{settings_url}/sync").raise_for_status().json()
            self.assertTrue(status["errors"])
            self.assertTrue(folder.is_symlink())
            self.assertEqual(outside.read_bytes(), previous)

    def test_change_export_root_keeps_relative_paths(self):
        with self.export_client() as (client, vault):
            book = client.post("/api/books", json={"title": "Novel", "author": "Author"}).raise_for_status().json()["id"]
            client.post(f"/api/books/{book}/highlights", json={"quote": "A quote"}).raise_for_status()
            settings = "/api/obsidian/settings"
            first = vault / "first"
            second = vault / "second"
            config = {"enabled": True, "root_folder": str(first)}
            client.put(settings, json=config).raise_for_status()
            old = first / "Author/Novel.md"
            client.patch(f"/api/books/{book}", json={"title": "Revised"}).raise_for_status()
            self.eventually(lambda: "# Revised" in old.read_text())
            client.put(settings, json={**config, "root_folder": str(second)}).raise_for_status()
            self.assertTrue(old.is_file())
            self.assertIn("# Revised", (second / "Author/Novel.md").read_text())

    def test_collisions_and_unrelated_notes(self):
        with tempfile.TemporaryDirectory() as directory:
            vault = Path(directory)
            with (
                patch.object(database, "DB_PATH", str(vault / "library.db")),
                patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": directory}),
                TestClient(app) as client,
            ):
                for title in ("Same title", "Preexisting"):
                    book = client.post("/api/books", json={"title": title}).raise_for_status().json()["id"]
                    client.post(f"/api/books/{book}/highlights", json={"quote": "Quote"}).raise_for_status()
                export = vault / "Notes/Unknown author"
                export.mkdir(parents=True)
                existing = export / "Preexisting.md"
                existing.write_text("Unrelated")
                url = "/api/obsidian/settings"
                config = {"enabled": True, "root_folder": str(vault / "Notes")}
                self.assertEqual(client.put(url, json=config).status_code, 422)
                self.assertEqual(existing.read_text(), "Unrelated")
                self.assertFalse(client.get(url).json()["config"]["enabled"])
                existing.unlink()
                client.put(url, json=config).raise_for_status()
                self.assertTrue((export / "Same title.md").is_file())
                later = client.post("/api/books", json={"title": "Same title", "author": "Different author"}).raise_for_status().json()["id"]
                client.post(f"/api/books/{later}/highlights", json={"quote": "Different quote"}).raise_for_status()
                duplicate = export.parent / "Different author/Same title (2).md"
                self.eventually(duplicate.is_file)
                self.assertIn("“Different quote”", duplicate.read_text())
                self.assertIn("“Quote”", (export / "Same title.md").read_text())
                self.assertTrue(existing.is_file())
                existing.write_text("Damaged export\n" + existing.read_text().replace("By ", "From "))
                self.assertTrue(client.post(f"{url}/sync").json()["errors"])
                self.assertTrue(existing.read_text().startswith("Damaged export"))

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
                config = {"enabled": True, "root_folder": str(root / "missing")}
                for path in ("../relative", "/elsewhere", "relative", str(root / ".git"),
                             str(root / "link"), str(root / "occupied.md")):
                    with self.subTest(path=path):
                        self.assertEqual(client.put(url, json={**config, "root_folder": path}).status_code, 422)
                self.assertIs(client.post(url + "/validate", json=config).json(), True)
                client.put(url, json=config).raise_for_status()
                self.assertFalse((root / "missing").exists())
                saved = client.get(url).json()["config"]
                config["root_folder"] = str(root / "another")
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

                config = {"enabled": True, "root_folder": str(vault)}
                self.assertTrue(client.put(url, json=config).json()["config"]["automated"])
                note = vault / "Unknown author/Novel.md"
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
