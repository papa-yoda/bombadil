CREATE TABLE IF NOT EXISTS books (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    author          TEXT,
    isbn            TEXT,
    year_published  INTEGER,
    pages           INTEGER,
    status          TEXT NOT NULL DEFAULT 'TBR'
                    CHECK (status IN ('TBR', 'Up Next', 'Reading', 'Paused', 'Finished', 'DNF')),
    rating          INTEGER CHECK (rating BETWEEN 1 AND 5),
    format          TEXT CHECK (format IN ('Physical', 'eBook', 'Audiobook')),
    date_started    TEXT,
    date_finished   TEXT,
    notes           TEXT,
    edition         TEXT,
    goodreads_url   TEXT,
    cover_url       TEXT,
    calibre_id      INTEGER,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    item_type       TEXT CHECK (item_type IN ('Book', 'Essay', 'Comic', 'Poem')),
    source_url      TEXT,
    current_page    INTEGER,
    progress        REAL,
    notion_page_id  TEXT UNIQUE,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS author_aliases (
    alias_key TEXT PRIMARY KEY,
    preferred_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS genres (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

INSERT OR IGNORE INTO genres (name) VALUES
    ('Fiction'), ('Non-Fiction'), ('Fantasy'), ('Science Fiction'),
    ('Literary Fiction'), ('Mystery'), ('Thriller'), ('Romance'),
    ('Horror'), ('Historical Fiction'), ('Biography'), ('Philosophy'),
    ('Religion'), ('Self-Help'), ('Poetry');

CREATE TABLE IF NOT EXISTS book_genres (
    book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    genre_id INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, genre_id)
);

CREATE TABLE IF NOT EXISTS lists (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS book_lists (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    PRIMARY KEY (book_id, list_id)
);

CREATE TABLE IF NOT EXISTS kosync_users (
    username TEXT PRIMARY KEY,
    password TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kosync_documents (
    document   TEXT PRIMARY KEY,
    book_id    INTEGER REFERENCES books(id) ON DELETE SET NULL,
    title      TEXT,
    filename   TEXT,
    progress   TEXT,
    percentage REAL,
    device     TEXT,
    device_id  TEXT,
    timestamp  INTEGER,
    activity_started INTEGER,
    activity_high REAL,
    activity_confirmed INTEGER NOT NULL DEFAULT 0,
    activity_owner TEXT,
    manually_unlinked INTEGER NOT NULL DEFAULT 0,
    inbox_dismissal TEXT CHECK (inbox_dismissal IN ('legacy', 'manual')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reading_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id   INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    date      TEXT NOT NULL,
    pages     INTEGER NOT NULL,
    from_page INTEGER,
    to_page   INTEGER,
    source    TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reading_log_book_id ON reading_log(book_id);
CREATE INDEX IF NOT EXISTS idx_reading_log_date ON reading_log(date);

CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
CREATE INDEX IF NOT EXISTS idx_books_title  ON books(title);
CREATE INDEX IF NOT EXISTS idx_kosync_documents_book_id ON kosync_documents(book_id);

CREATE TABLE IF NOT EXISTS highlights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('manual', 'koreader')),
    source_key TEXT,
    quote TEXT NOT NULL,
    note TEXT,
    location TEXT,
    source_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    highlighted_at TEXT,
    UNIQUE (book_id, source_key)
);

CREATE INDEX IF NOT EXISTS idx_highlights_book_id ON highlights(book_id);

CREATE TABLE IF NOT EXISTS ai_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    base_url TEXT,
    protocol TEXT NOT NULL CHECK (protocol IN ('native', 'compatible', 'responses', 'claude', 'gemini')),
    model TEXT NOT NULL,
    api_key TEXT,
    verified INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ai_lookup_settings (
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
);

CREATE TABLE IF NOT EXISTS integration_settings (
    integration TEXT PRIMARY KEY CHECK (integration = 'ebook-library'),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    folder TEXT
);

CREATE TABLE IF NOT EXISTS ebook_storage_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    backend TEXT NOT NULL CHECK (backend IN ('builtin', 'calibre'))
);

CREATE TABLE IF NOT EXISTS stored_ebooks (
    id TEXT PRIMARY KEY,
    book_id INTEGER NOT NULL UNIQUE REFERENCES books(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    source_mtime_ns INTEGER,
    fmt TEXT NOT NULL DEFAULT 'epub'
);

CREATE TABLE IF NOT EXISTS koreader_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    progress_sync INTEGER NOT NULL DEFAULT 1,
    ebook_delivery INTEGER NOT NULL DEFAULT 0,
    auto_send INTEGER NOT NULL DEFAULT 0,
    highlight_uploads INTEGER NOT NULL DEFAULT 0,
    auto_link INTEGER NOT NULL DEFAULT 1,
    show_untracked INTEGER NOT NULL DEFAULT 1,
    auto_start INTEGER NOT NULL DEFAULT 1,
    auto_finish INTEGER NOT NULL DEFAULT 1,
    activity_window_minutes INTEGER NOT NULL DEFAULT 30,
    completion_review_percent INTEGER NOT NULL DEFAULT 95
);

CREATE TABLE IF NOT EXISTS koreader_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    token_digest TEXT NOT NULL UNIQUE,
    last_seen INTEGER NOT NULL,
    auto_receive INTEGER NOT NULL DEFAULT 0,
    ebook_delivery INTEGER NOT NULL DEFAULT 0,
    highlight_uploads INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS koreader_pairing (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    code_digest TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    paired_device_id INTEGER REFERENCES koreader_devices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS koreader_pairing_requests (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    code        TEXT NOT NULL UNIQUE,
    token_digest TEXT NOT NULL UNIQUE,
    expires_at  INTEGER NOT NULL,
    device_id   INTEGER REFERENCES koreader_devices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS koreader_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL REFERENCES koreader_devices(id) ON DELETE CASCADE,
    ebook_id TEXT NOT NULL REFERENCES stored_ebooks(id) ON DELETE CASCADE,
    delivered_at INTEGER,
    UNIQUE (device_id, ebook_id)
);

CREATE INDEX IF NOT EXISTS idx_koreader_deliveries_ebook ON koreader_deliveries(ebook_id);

CREATE TABLE IF NOT EXISTS obsidian_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config TEXT NOT NULL,
    synced_at TEXT,
    errors TEXT NOT NULL DEFAULT '[]',
    successful_paths TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS obsidian_notes (
    vault TEXT NOT NULL,
    path TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (vault, path)
);

-- Keep assigned paths reserved after deletion so old links cannot target a different book.
CREATE TABLE IF NOT EXISTS obsidian_book_paths (
    book_id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS obsidian_block_namespace (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    namespace TEXT NOT NULL
);

INSERT OR IGNORE INTO obsidian_block_namespace (id, namespace) VALUES (1, lower(hex(randomblob(16))));

CREATE TABLE IF NOT EXISTS ebook_formats (
 book_id INTEGER REFERENCES books(id) ON DELETE CASCADE, fmt TEXT, filename TEXT NOT NULL,
 content BLOB NOT NULL, PRIMARY KEY(book_id,fmt)
);
CREATE TABLE IF NOT EXISTS calibre_monitor (
 library TEXT PRIMARY KEY, enabled INTEGER DEFAULT 0, checked TEXT
);
CREATE TABLE IF NOT EXISTS calibre_entries (
 library TEXT, remote_id INTEGER, state TEXT, book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
 detail TEXT, PRIMARY KEY(library,remote_id)
);
CREATE TABLE IF NOT EXISTS calibre_uploads (
 book_id INTEGER REFERENCES books(id) ON DELETE CASCADE, fmt TEXT, library TEXT, filename TEXT,
 state TEXT CHECK(state IN ('pending','success','failed')), attempts INTEGER DEFAULT 0,
 token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
 due REAL DEFAULT 0, detail TEXT, PRIMARY KEY(book_id,fmt)
);
CREATE TABLE IF NOT EXISTS calibre_import_formats (
 library TEXT, remote_id INTEGER, fmt TEXT, filename TEXT,
 book_id INTEGER REFERENCES books(id) ON DELETE CASCADE,
 PRIMARY KEY(library,remote_id,fmt)
);
