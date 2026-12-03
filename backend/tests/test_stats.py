from datetime import date
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import database
from app.main import app
from app.routers import stats


class FixedDate(date):
    @classmethod
    def today(cls):
        return cls(2026, 1, 10)


class ReadingActivityTest(unittest.TestCase):
    def test_weekly_book_ids_match_counts_and_range(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "stats.sqlite"
            with (
                patch.object(database, "DB_PATH", str(path)),
                patch.object(stats, "date", FixedDate),
                TestClient(app) as client,
            ):
                book_ids = {}
                for finish in ("2024-12-31", "2025-01-02", "2025-01-06", "2025-01-12", "2025-01-13"):
                    book = client.post("/api/books", json={
                        "title": f"Book finished on {finish}", "status": "Finished", "date_finished": finish,
                    })
                    book.raise_for_status()
                    book_ids[finish] = book.json()["id"]

                with sqlite3.connect(path) as conn:
                    conn.execute(
                        "INSERT INTO reading_log (book_id, date, pages) VALUES (?, ?, ?)",
                        (book_ids["2025-01-13"], "2025-01-20", 12),
                    )

                url = "/api/stats/reading-activity"
                weekly = client.get(url, params={"resolution": "week", "include_book_ids": "true"})
                weekly.raise_for_status()
                periods = weekly.json()
                self.assertEqual(
                    {row["period"]: set(row["book_ids"]) for row in periods},
                    {
                        "2024-W53": {book_ids["2024-12-31"]},
                        "2025-W00": {book_ids["2025-01-02"]},
                        "2025-W01": {book_ids["2025-01-06"], book_ids["2025-01-12"]},
                        "2025-W02": {book_ids["2025-01-13"]},
                        "2025-W03": set(),
                    },
                )
                self.assertTrue(all(row["books"] == len(row["book_ids"]) for row in periods))

                trailing = client.get(url, params={
                    "resolution": "week", "range": "trailing_1y", "include_book_ids": "true",
                })
                trailing.raise_for_status()
                first = trailing.json()[0]
                self.assertEqual((first["period"], first["books"], first["book_ids"]), (
                    "2025-W01", 1, [book_ids["2025-01-12"]],
                ))

                default = client.get(url, params={"resolution": "week"})
                default.raise_for_status()
                self.assertEqual(
                    default.json(),
                    [{key: value for key, value in row.items() if key != "book_ids"} for row in periods],
                )
