import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import reset_dev_db


class ResetDevDatabaseTest(unittest.TestCase):
    def test_failed_seed_keeps_previous_database(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "reading_tracker.db"
            with patch.object(reset_dev_db, "DEV_DB_PATH", path):
                reset_dev_db.reset_dev_db()
                with closing(sqlite3.connect(path)) as conn, conn:
                    original_title = conn.execute("SELECT title FROM books WHERE id = 1").fetchone()[0]
                    conn.execute("UPDATE books SET title = 'Local edit' WHERE id = 1")

                seed_library = reset_dev_db.seed_library

                def fail_after_insert(conn, today):
                    seed_library(conn, today)
                    raise RuntimeError("Simulated failure")

                with patch.object(reset_dev_db, "seed_library", side_effect=fail_after_insert):
                    with self.assertRaisesRegex(RuntimeError, "Simulated failure"):
                        reset_dev_db.reset_dev_db()

                with closing(sqlite3.connect(path)) as conn:
                    self.assertEqual(conn.execute("SELECT title FROM books WHERE id = 1").fetchone()[0], "Local edit")

                reset_dev_db.reset_dev_db()
                with closing(sqlite3.connect(path)) as conn:
                    self.assertEqual(conn.execute("SELECT title FROM books WHERE id = 1").fetchone()[0], original_title)
