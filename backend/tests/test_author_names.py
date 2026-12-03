import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import database
from app.main import app
from app.services.ai_lookup import LookupCandidate


class AuthorNamesTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.vault = directory / "vault"
        self.vault.mkdir()
        self.enterContext(patch.object(database, "DB_PATH", str(directory / "library.db")))
        self.enterContext(patch.dict("os.environ", {"BOMBADIL_OBSIDIAN_VAULT": str(self.vault)}))
        self.client = self.enterContext(TestClient(app))

    def add(self, title, author, **fields):
        return self.client.post("/api/books", json={"title": title, "author": author, **fields}).raise_for_status().json()

    def book(self, book_id):
        return self.client.get(f"/api/books/{book_id}").raise_for_status().json()

    def enable_ai_fixture(self):
        with closing(sqlite3.connect(database.DB_PATH)) as conn, conn:
            conn.execute("UPDATE ai_lookup_settings SET enabled = 1 WHERE id = 1")

    def lookup(self, author, *, similar_to=None):
        candidate = LookupCandidate(title="AI suggestion", author=author)
        with patch("app.routers.ai_lookup._run_lookup", return_value=[candidate]):
            endpoint, body = ("similar", {"book_id": similar_to}) if similar_to else ("lookup", {"query": "test"})
            result, = self.client.post(f"/api/ai/{endpoint}", json=body).raise_for_status().json()
        self.assertEqual(result["author"], author)
        return result

    def test_catalog_uses_saved_names_and_single_edit_does_not_remember_alias(self):
        first = self.add("First book", "Old credit")["id"]
        second = self.add("Second book", "Old credit")["id"]
        uncredited = self.add("Uncredited", None)["id"]
        authors = "/api/books/authors"
        self.assertEqual(self.client.get(authors).json(), ["Old credit"])
        self.client.patch(f"/api/books/{first}", json={"author": "New Author"}).raise_for_status()
        self.assertEqual(self.client.get(authors).json(), ["New Author", "Old credit"])
        self.assertEqual(self.book(second)["author"], "Old credit")
        self.client.patch(f"/api/books/{first}", json={"author": None}).raise_for_status()
        self.assertEqual(self.client.get(authors).json(), ["Old credit"])
        self.assertEqual(self.client.get(f"/api/books/{uncredited}/author-credit").json(), {"author": None, "books": []})
        self.enable_ai_fixture()
        self.assertEqual(self.lookup("Old credit")["author_matches"], [])

    def test_confirmed_bulk_cleanup_is_atomic_and_reconciles_markdown(self):
        old = "al-Ghazzālī"
        preferred = "Al-Ghazali"
        first = self.add("First book", old)["id"]
        second = self.add("Second book", old)["id"]
        other = self.add("Other book", "Other Author")["id"]
        book_url = f"/api/books/{first}"
        highlight = self.client.post(f"{book_url}/highlights", json={"quote": "Keep this quote"}).raise_for_status().json()
        settings = "/api/obsidian/settings"
        self.client.put(settings, json={
            "enabled": True, "automated": False, "root_folder": str(self.vault),
        }).raise_for_status()
        self.client.post(f"{settings}/sync").raise_for_status()
        original = self.vault / old / "First book.md"
        original.write_text("Personal text\n" + original.read_text())
        preview_url = f"{book_url}/author-credit"
        self.assertEqual(self.client.get(preview_url).json(), {
            "author": old, "books": [{"id": first, "title": "First book"}, {"id": second, "title": "Second book"}],
        })
        late = self.add("Added after preview", old)["id"]
        data = {"author": preferred, "title": "Edited title", "author_review": {"author": old, "book_ids": [first, second]}}
        self.assertEqual(self.client.patch(book_url, json=data).status_code, 409)
        self.assertEqual(self.book(first)["title"], "First book")
        self.assertEqual(self.book(second)["author"], old)
        data["author_review"]["book_ids"].append(late)
        self.client.patch(book_url, json=data).raise_for_status()
        self.assertEqual(self.book(first)["title"], "Edited title")
        self.assertEqual(self.book(second)["title"], "Second book")
        for book_id in (first, second, late):
            self.assertEqual(self.book(book_id)["author"], preferred)
        self.assertEqual(self.book(other)["author"], "Other Author")
        self.assertEqual(self.client.get(f"{book_url}/highlights").json()[0]["id"], highlight["id"])
        self.assertEqual(self.client.post(f"{settings}/sync").json()["errors"], [])
        self.assertTrue(original.read_text().startswith("Personal text\n"))
        self.assertIn("# Edited title", original.read_text())
        self.assertIn(f"By {preferred}", original.read_text())
        self.assertIn("Keep this quote", original.read_text())
        self.enable_ai_fixture()
        self.assertEqual(self.lookup(old)["author_matches"], [{"name": preferred, "remembered": True}])

    def test_ai_suggestions_keep_accept_and_forget(self):
        seed = self.add("First book", "Al-Ghazali")["id"]
        self.add("Second book", "Rumi (Jalāl ad-Dīn Muḥammad Balkhī)")
        self.add("Third book", "Jalalu'l-Din Rumi")
        self.add("Fourth book", "Alice Smith")
        self.enable_ai_fixture()
        old = "al-Ghazzālī"
        self.assertEqual(self.lookup(old)["author_matches"], [{"name": "Al-Ghazali", "remembered": False}])
        self.assertEqual(self.lookup("AL GHAZALI")["author_matches"], [{"name": "Al-Ghazali", "remembered": False}])
        self.assertEqual(self.lookup("Robert Smith")["author_matches"], [])
        kept = self.add("Kept credit", old)
        self.assertEqual(kept["author"], old)
        self.assertFalse(self.lookup(old)["author_matches"][0]["remembered"])
        self.add("Accepted credit", "Al-Ghazali", author_variant=old)
        self.assertTrue(self.lookup(old)["author_matches"][0]["remembered"])
        remaining = self.client.delete("/api/books/author-alias", params={"author": old, "preferred": "Al-Ghazali"})
        self.assertEqual(remaining.raise_for_status().json(), [{"name": "Al-Ghazali", "remembered": False}])

        candidate = self.lookup("Rumi", similar_to=seed)
        matches = candidate["author_matches"]
        self.assertEqual({item["name"] for item in matches}, {"Rumi (Jalāl ad-Dīn Muḥammad Balkhī)", "Jalalu'l-Din Rumi"})
        result = self.client.post("/api/ai/import-recommendation", json={
            **candidate, "author": "Jalalu'l-Din Rumi", "author_variant": "Rumi",
        }).raise_for_status().json()
        self.assertEqual(result["book"]["author"], "Jalalu'l-Din Rumi")
        self.assertEqual(self.lookup("Rumi")["author_matches"][0], {"name": "Jalalu'l-Din Rumi", "remembered": True})
        existing = self.add("Previously added", "Rumi")
        duplicate = self.client.post("/api/ai/import-recommendation", json={
            **candidate, "title": existing["title"], "author": "Jalalu'l-Din Rumi", "author_variant": "Rumi",
        }).raise_for_status().json()
        self.assertTrue(duplicate["already_added"])
        self.assertEqual(duplicate["book"]["id"], existing["id"])
        self.assertEqual(self.lookup("Rumi (Jalāl ad-Dīn Muḥammad Balkhī)")["author_matches"], [
            {"name": "Rumi", "remembered": False},
            {"name": "Jalalu'l-Din Rumi", "remembered": False},
        ])

    def test_shared_match_endpoint_and_alias_only_book_edit(self):
        current = self.add("First book", "Al-Ghazali")
        incoming = "al-Ghazzālī"

        def matches():
            return self.client.get("/api/books/author-matches", params={"author": incoming}).raise_for_status().json()

        self.assertEqual(matches(), [{"name": "Al-Ghazali", "remembered": False}])
        endpoint = f"/api/books/{current['id']}"
        invalid = self.client.patch(endpoint, json={"author": None, "author_variant": incoming})
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(self.book(current["id"])["author"], "Al-Ghazali")
        accepted = self.client.patch(endpoint, json={"author": "Al-Ghazali", "author_variant": incoming})
        self.assertEqual(accepted.raise_for_status().json()["updated_at"], current["updated_at"])
        self.assertEqual(matches(), [{"name": "Al-Ghazali", "remembered": True}])

    def test_opt_in_bulk_review_uses_effective_author_and_preserves_unrelated_rows(self):
        self.add("Preferred credit", "Al-Ghazali")
        self.add("Preferred Rumi credit", "Rumi")
        uncredited = self.add("Existing uncredited", None)
        gz_variant = "al-Ghazzālī"
        rumi_variant = "Jalalu'l-Din Rumi"
        provider = {"Needs review": gz_variant, "Existing uncredited": rumi_variant}

        def lookup(title, author):
            return {"title": title, "author": provider[title]} if title in provider else None

        def bulk(books, review=True):
            return self.client.post("/api/books/bulk", json={"review_authors": review, "books": books}).raise_for_status().json()

        with patch("app.routers.books.get_best_match", side_effect=lookup):
            preview = bulk([
                {"title": "Needs review", "author": "Entered credit", "lists": ["Reviewed"]},
                {"title": "New author", "author": "Alice Example"},
                {"title": "Existing uncredited"},
            ])
            self.assertEqual(preview["needs_author_review"], 2)
            self.assertEqual(preview["created"], 1)
            first, unaffected, update = preview["results"]
            self.assertEqual(unaffected["action"], "created")
            self.assertEqual(first["incoming_author"], gz_variant)
            self.assertEqual(first["author_matches"], [{"name": "Al-Ghazali", "remembered": False}])
            self.assertEqual(update["incoming_author"], rumi_variant)
            self.assertIsNone(self.book(uncredited["id"])["author"])
            self.assertEqual(self.client.get("/api/lists").json(), [])

            choice = {"incoming": gz_variant, "preferred": "Al-Ghazali"}
            provider["Needs review"] = "Changed metadata"
            stale = bulk([{"title": "Needs review", "author_choice": choice}])["results"][0]
            self.assertEqual(stale["action"], "needs_author_review")
            self.assertEqual(stale["incoming_author"], "Changed metadata")
            self.assertEqual(stale["author_matches"], [])
            provider["Needs review"] = gz_variant

            accepted, kept = bulk([
                {"title": "Needs review", "author_choice": choice, "lists": ["Reviewed"]},
                {"title": "Existing uncredited", "author_choice": {"incoming": rumi_variant, "preferred": None}},
            ])["results"]
            self.assertEqual(self.book(accepted["book_id"])["author"], "Al-Ghazali")
            self.assertEqual(self.book(accepted["book_id"])["lists"], ["Reviewed"])
            self.assertEqual(kept["action"], "updated")
            self.assertEqual(self.book(uncredited["id"])["author"], rumi_variant)
            self.assertEqual(self.client.get("/api/books/author-matches", params={"author": gz_variant}).json(), [
                {"name": "Al-Ghazali", "remembered": True},
            ])
            self.assertEqual(self.client.get("/api/books/author-matches", params={"author": rumi_variant}).json(), [
                {"name": "Rumi", "remembered": False},
            ])
            legacy = bulk([{"title": "Legacy import", "author": gz_variant}], review=False)["results"][0]
            self.assertEqual(legacy["action"], "created")
            self.assertEqual(self.book(legacy["book_id"])["author"], gz_variant)
