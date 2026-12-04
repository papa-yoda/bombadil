import json
import logging
import os
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from app.services.list_names import initialize_list_names

logger = logging.getLogger(__name__)

DB_PATH = os.environ.get("DATABASE_PATH", str(Path(__file__).parent.parent / "reading_tracker.db"))
SCHEMA_PATH = Path(__file__).parent.parent / "schema.sql"
DEFAULT_AI_MODEL = "gemma4:e4b"


def get_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
    finally:
        conn.close()


def init_db(db_path: str | Path | None = None) -> None:
    schema = SCHEMA_PATH.read_text()
    conn = sqlite3.connect(DB_PATH if db_path is None else db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(schema)

    # Rebuild legacy books tables to update the status constraint atomically.
    conn.execute("BEGIN IMMEDIATE")
    if "token" not in {r["name"] for r in conn.execute("PRAGMA table_info(calibre_uploads)")}:
        conn.execute("ALTER TABLE calibre_uploads ADD COLUMN token TEXT NOT NULL DEFAULT ''")
        conn.execute("UPDATE calibre_uploads SET token=lower(hex(randomblob(16)))")
        conn.execute("""UPDATE calibre_uploads SET state='pending', attempts=0, due=0, detail=NULL
                        WHERE detail='No item with that key' AND state IN ('failed','pending')""")
    definition = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'books'").fetchone()[0]
    if "'Paused'" not in definition:
        table_definition = schema.split(";", 1)[0].replace("IF NOT EXISTS books", "books_migrated")
        old_columns = {row[1] for row in conn.execute("PRAGMA table_info(books)")}
        sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'books'").fetchone()
        try:
            conn.execute(table_definition)
            columns = [row[1] for row in conn.execute("PRAGMA table_info(books_migrated)") if row[1] in old_columns]
            names = ", ".join(columns)
            conn.execute(f"INSERT INTO books_migrated ({names}) SELECT {names} FROM books")
            conn.execute("DROP TABLE books")
            conn.execute("ALTER TABLE books_migrated RENAME TO books")
            if sequence:
                conn.execute("DELETE FROM sqlite_sequence WHERE name = 'books'")
                conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('books', ?)", sequence)
            conn.execute("CREATE INDEX idx_books_status ON books(status)")
            conn.execute("CREATE INDEX idx_books_title ON books(title)")
        except Exception:
            conn.rollback()
            raise

    if "highlighted_at" not in {row["name"] for row in conn.execute("PRAGMA table_info(highlights)")}:
        conn.execute("ALTER TABLE highlights ADD COLUMN highlighted_at TEXT")
    initialize_list_names(conn)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_books_calibre_id ON books(calibre_id)")
    document_columns = {row[1] for row in conn.execute("PRAGMA table_info(kosync_documents)")}
    for column, sql_type in (
        ("title", "TEXT"), ("filename", "TEXT"), ("activity_started", "INTEGER"),
        ("activity_high", "REAL"), ("activity_confirmed", "INTEGER NOT NULL DEFAULT 0"),
        ("activity_owner", "TEXT"),
        ("manually_unlinked", "INTEGER NOT NULL DEFAULT 0"),
    ):
        if column not in document_columns:
            conn.execute(f"ALTER TABLE kosync_documents ADD COLUMN {column} {sql_type}")
    if "inbox_dismissal" not in document_columns:
        conn.execute(
            """ALTER TABLE kosync_documents ADD COLUMN inbox_dismissal TEXT
               CHECK (inbox_dismissal IN ('legacy', 'manual'))"""
        )
        _clean_legacy_kosync_documents(conn)
    # Retire the shared-folder preference. Ebook files and imported highlights are stored separately.
    conn.execute("DELETE FROM integration_settings WHERE integration = 'device-file-sync'")

    koreader_columns = {row[1] for row in conn.execute("PRAGMA table_info(koreader_settings)")}
    for column, default in (
        ("auto_link", 1), ("show_untracked", 1), ("auto_start", 1), ("auto_finish", 1),
        ("activity_window_minutes", 30), ("completion_review_percent", 95),
    ):
        if column not in koreader_columns:
            conn.execute(f"ALTER TABLE koreader_settings ADD COLUMN {column} INTEGER NOT NULL DEFAULT {default}")
    device_columns = {row["name"] for row in conn.execute("PRAGMA table_info(koreader_devices)")}
    for column in ("ebook_delivery", "highlight_uploads"):
        if column not in device_columns:
            conn.execute(f"ALTER TABLE koreader_devices ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0")
            conn.execute(f"""UPDATE koreader_devices SET {column} =
                COALESCE((SELECT {column} FROM koreader_settings WHERE id = 1), 0)""")
    if "ebook_delivery" not in device_columns:
        conn.execute("""UPDATE koreader_devices SET auto_receive = 0
                       WHERE ebook_delivery = 0 OR NOT EXISTS (SELECT 1 FROM koreader_settings WHERE auto_send = 1)""")
    if "paired_device_id" not in {row["name"] for row in conn.execute("PRAGMA table_info(koreader_pairing)")}:
        conn.execute("""ALTER TABLE koreader_pairing ADD COLUMN paired_device_id
                      INTEGER REFERENCES koreader_devices(id) ON DELETE CASCADE""")
    # Old releases allowed global permissions with an empty device list.
    conn.execute("""UPDATE koreader_settings SET ebook_delivery = 0, auto_send = 0, highlight_uploads = 0
                    WHERE NOT EXISTS (SELECT 1 FROM koreader_devices)""")

    ai_columns = {row[1] for row in conn.execute("PRAGMA table_info(ai_lookup_settings)")}
    for column in ("prompt", "similar_prompt"):
        if column not in ai_columns:
            conn.execute(f"ALTER TABLE ai_lookup_settings ADD COLUMN {column} TEXT")
    if "active_provider_id" not in ai_columns:
        conn.execute("ALTER TABLE ai_lookup_settings ADD COLUMN active_provider_id INTEGER NOT NULL DEFAULT 1 REFERENCES ai_providers(id)")
    for column in ("lookup_provider_id", "similar_provider_id"):
        if column not in ai_columns:
            conn.execute(f"""
                ALTER TABLE ai_lookup_settings ADD COLUMN {column}
                INTEGER REFERENCES ai_providers(id) ON DELETE SET NULL
            """)

    if "enabled" not in ai_columns:
        conn.execute("ALTER TABLE ai_lookup_settings ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))")

    # Seed the local provider on first use, or repair a legacy reference to it.
    # An existing settings row with no default can represent deliberate removal.
    seeded = conn.execute(
        """INSERT INTO ai_providers (id, name, protocol, model)
           SELECT 1, 'Local server', 'native',
                  COALESCE((SELECT model FROM ai_lookup_settings WHERE id = 1), ?)
           WHERE NOT EXISTS (SELECT 1 FROM ai_providers)
             AND NOT EXISTS (SELECT 1 FROM ai_lookup_settings WHERE active_provider_id IS NULL)""",
        (DEFAULT_AI_MODEL,),
    )
    conn.execute("""
        INSERT OR IGNORE INTO ai_lookup_settings (id, model, active_provider_id, enabled)
        SELECT 1, model, id, ? FROM ai_providers ORDER BY id LIMIT 1
    """, (seeded.rowcount == 0,))
    conn.commit()

    # Extend stored provider protocols and support an empty provider list.
    provider_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'ai_providers'").fetchone()[0]
    settings_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'ai_lookup_settings'").fetchone()[0]
    active_required = any(row["name"] == "active_provider_id" and row["notnull"]
                          for row in conn.execute("PRAGMA table_info(ai_lookup_settings)"))
    if "'gemini'" not in provider_sql or active_required or "NULLIF(TRIM(search_key)" in settings_sql:
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("BEGIN IMMEDIATE")
        if "'gemini'" not in provider_sql:
            conn.execute(
                """CREATE TABLE ai_providers_migrated (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    base_url TEXT,
                    protocol TEXT NOT NULL CHECK (protocol IN ('native', 'compatible', 'responses', 'claude', 'gemini')),
                    model TEXT NOT NULL,
                    api_key TEXT
                )"""
            )
            conn.execute("INSERT INTO ai_providers_migrated SELECT id, name, base_url, protocol, model, api_key FROM ai_providers")
            conn.execute("DROP TABLE ai_providers")
            conn.execute("ALTER TABLE ai_providers_migrated RENAME TO ai_providers")
        if active_required or "NULLIF(TRIM(search_key)" in settings_sql:
            conn.execute(
                """CREATE TABLE ai_lookup_settings_migrated (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    model TEXT NOT NULL,
                    web_search INTEGER NOT NULL DEFAULT 0 CHECK (web_search IN (0, 1)),
                    search_key TEXT,
                    prompt TEXT,
                    similar_prompt TEXT,
                    active_provider_id INTEGER REFERENCES ai_providers(id) ON DELETE SET NULL,
                    lookup_provider_id INTEGER REFERENCES ai_providers(id) ON DELETE SET NULL,
                    similar_provider_id INTEGER REFERENCES ai_providers(id) ON DELETE SET NULL,
                    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
                )"""
            )
            columns = ("id, model, web_search, search_key, prompt, similar_prompt, active_provider_id, "
                       "lookup_provider_id, similar_provider_id, enabled")
            conn.execute(
                f"INSERT INTO ai_lookup_settings_migrated ({columns}) SELECT {columns} FROM ai_lookup_settings"
            )
            conn.execute("DROP TABLE ai_lookup_settings")
            conn.execute("ALTER TABLE ai_lookup_settings_migrated RENAME TO ai_lookup_settings")
        conn.commit()
        conn.execute("PRAGMA foreign_keys = ON")

    if "verified" not in {row["name"] for row in conn.execute("PRAGMA table_info(ai_providers)")}:
        conn.execute("ALTER TABLE ai_providers ADD COLUMN verified INTEGER NOT NULL DEFAULT 0")

    # Store request preferences with each provider. Seed legacy rows once so switching
    # configurations keeps the behavior that previously followed the global search switch.
    conn.execute("BEGIN IMMEDIATE")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS ai_provider_options (
            provider_id INTEGER PRIMARY KEY REFERENCES ai_providers(id) ON DELETE CASCADE,
            thinking_level TEXT,
            search_mode TEXT NOT NULL CHECK (search_mode IN ('off', 'provider')),
            max_output_tokens INTEGER
        )
    """)
    conn.execute("""
        INSERT OR IGNORE INTO ai_provider_options (provider_id, thinking_level, search_mode, max_output_tokens)
        SELECT id,
            CASE protocol WHEN 'native' THEN 'off' END,
            CASE WHEN COALESCE((SELECT web_search FROM ai_lookup_settings WHERE id = 1), 0) = 0 THEN 'off'
                 WHEN protocol = 'responses' OR (protocol = 'compatible' AND
                      rtrim(base_url, '/') IN ('https://api.openai.com', 'https://api.openai.com/v1')) THEN 'provider'
                 ELSE 'off' END,
            CASE WHEN protocol = 'native' THEN 2000
                 WHEN protocol = 'responses' OR (protocol = 'compatible' AND
                      rtrim(base_url, '/') IN ('https://api.openai.com', 'https://api.openai.com/v1')) THEN 3000 END
        FROM ai_providers
    """)
    # Retire hosted search without enabling a new service on anyone's behalf.
    conn.execute("""
        UPDATE ai_provider_options SET search_mode = 'off'
        WHERE search_mode = 'hosted' OR (
            search_mode <> 'off' AND provider_id IN (SELECT id FROM ai_providers WHERE protocol = 'native')
        )
    """)
    conn.execute("UPDATE ai_lookup_settings SET search_key = NULL WHERE search_key IS NOT NULL")
    conn.commit()

    if "active" not in {row["name"] for row in conn.execute("PRAGMA table_info(obsidian_notes)")}:
        conn.execute("ALTER TABLE obsidian_notes ADD COLUMN active INTEGER NOT NULL DEFAULT 1")
    if "successful_paths" not in {row["name"] for row in conn.execute("PRAGMA table_info(obsidian_settings)")}:
        conn.execute("ALTER TABLE obsidian_settings ADD COLUMN successful_paths TEXT NOT NULL DEFAULT '[]'")
    _migrate_markdown_export_settings(conn)

    # Backfill reading_log from finished books (one-time, idempotent)
    _backfill_reading_log(conn)

    conn.close()


def _migrate_markdown_export_settings(conn: sqlite3.Connection) -> None:
    row = conn.execute("SELECT config FROM obsidian_settings WHERE id = 1").fetchone()
    if row is None:
        return
    config = json.loads(row["config"])
    if "filename_template" not in config and "headings" not in config:
        return

    template = config.pop("filename_template", "")
    config.pop("headings", None)
    if template and "root_folder" not in config:
        root = Path("/")
        for part in Path(template).parent.parts[1:]:
            if "{" in part:
                break
            root /= part
        config["root_folder"] = str(root)
    with conn:
        conn.execute("UPDATE obsidian_settings SET config = ? WHERE id = 1", (json.dumps(config),))


def _clean_legacy_kosync_documents(conn: sqlite3.Connection) -> None:
    from app.services.koreader_documents import match_documents

    rows = conn.execute(
        """SELECT document, timestamp FROM kosync_documents
           WHERE NULLIF(TRIM(title), '') IS NULL AND NULLIF(TRIM(filename), '') IS NULL
             AND ((timestamp IS NOT NULL AND book_id IS NULL)
               OR (timestamp IS NULL AND progress IS NULL AND percentage IS NULL
                   AND device IS NULL AND device_id IS NULL))"""
    ).fetchall()
    ambiguous: set[str] = set()
    matches = match_documents(conn, {row["document"] for row in rows}, ambiguous)
    unidentified = [row for row in rows if row["document"] not in matches and row["document"] not in ambiguous]
    conn.executemany(
        "UPDATE kosync_documents SET inbox_dismissal = 'legacy' WHERE document = ?",
        ((row["document"],) for row in unidentified if row["timestamp"] is not None),
    )
    conn.executemany(
        "DELETE FROM kosync_documents WHERE document = ?",
        ((row["document"],) for row in unidentified if row["timestamp"] is None),
    )


def _backfill_reading_log(conn: sqlite3.Connection) -> None:
    """Spread pages across date range for finished books missing reading_log entries."""
    existing_count = conn.execute("SELECT COUNT(*) FROM reading_log").fetchone()[0]
    if existing_count > 0:
        return

    # Compute average days to finish from books that have both dates
    pace_rows = conn.execute(
        """SELECT CAST(julianday(date_finished) - julianday(date_started) AS INTEGER) AS days
           FROM books
           WHERE status = 'Finished' AND date_started IS NOT NULL AND date_finished IS NOT NULL
             AND julianday(date_finished) > julianday(date_started)"""
    ).fetchall()
    avg_days = round(sum(r[0] for r in pace_rows) / len(pace_rows)) if pace_rows else 14

    books = conn.execute(
        """SELECT id, pages, date_started, date_finished, updated_at, created_at
           FROM books WHERE status = 'Finished' AND pages > 0"""
    ).fetchall()

    for book in books:
        book_id = book[0]
        total_pages = book[1]
        ds = book[2]
        df = book[3]
        fallback_date = book[4] or book[5]

        # Determine start and finish dates
        if ds and df:
            start = datetime.fromisoformat(ds).date()
            finish = datetime.fromisoformat(df).date()
        elif df:
            finish = datetime.fromisoformat(df).date()
            start = finish - timedelta(days=avg_days)
        elif ds:
            start = datetime.fromisoformat(ds).date()
            finish = start + timedelta(days=avg_days)
        else:
            finish = datetime.fromisoformat(fallback_date).date() if fallback_date else datetime.now().date()
            start = finish - timedelta(days=avg_days)

        if finish <= start:
            finish = start + timedelta(days=1)

        num_days = (finish - start).days + 1
        pages_per_day = total_pages // num_days
        remainder = total_pages % num_days

        cumulative = 0
        for i in range(num_days):
            day = start + timedelta(days=i)
            day_pages = pages_per_day + (1 if i == num_days - 1 and remainder else 0)
            if i == num_days - 1:
                day_pages = total_pages - cumulative
            if day_pages <= 0:
                continue
            from_page = cumulative
            cumulative += day_pages
            conn.execute(
                "INSERT INTO reading_log (book_id, date, pages, from_page, to_page, source) VALUES (?, ?, ?, ?, ?, ?)",
                (book_id, day.isoformat(), day_pages, from_page, cumulative, "backfill"),
            )

    conn.commit()
    logger.info("Backfilled reading_log for %d finished books", len(books))
