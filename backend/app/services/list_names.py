from __future__ import annotations

import sqlite3


def label_key(name: str) -> str:
    return name.strip().casefold()


def initialize_list_names(conn: sqlite3.Connection) -> None:
    if any(row[1] == "name_key" for row in conn.execute("PRAGMA table_info(lists)")):
        return

    conn.execute("ALTER TABLE lists ADD COLUMN name_key TEXT NOT NULL DEFAULT ''")
    rows = conn.execute("SELECT id, name FROM lists ORDER BY id").fetchall()
    reserved = {label_key(name) for _, name in rows}
    used: set[str] = set()
    for list_id, name in rows:
        key = label_key(name)
        if not key or key in used:
            base = name.strip() or "List"
            suffix = 2
            candidate = f"{base} ({suffix})"
            while label_key(candidate) in reserved:
                suffix += 1
                candidate = f"{base} ({suffix})"
            name = candidate
            key = label_key(name)
            reserved.add(key)
        conn.execute("UPDATE lists SET name = ?, name_key = ? WHERE id = ?", (name, key, list_id))
        used.add(key)
    conn.execute("CREATE UNIQUE INDEX lists_name_key ON lists(name_key)")


def get_or_create_list(conn: sqlite3.Connection, name: str) -> int | None:
    name = name.strip()
    if not name:
        return None
    key = label_key(name)
    conn.execute("INSERT INTO lists (name, name_key) VALUES (?, ?) ON CONFLICT(name_key) DO NOTHING", (name, key))
    return conn.execute("SELECT id FROM lists WHERE name_key = ?", (key,)).fetchone()[0]
