import re
import sqlite3
import unicodedata

from app.models import AuthorMatch


def credits(conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute("SELECT DISTINCT author FROM books WHERE author IS NOT NULL ORDER BY author COLLATE NOCASE, author")
    return [author for (author,) in rows if author.strip()]


def alias_key(name: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", name).casefold().split())


def remember(conn: sqlite3.Connection, variant: str, preferred: str) -> None:
    conn.execute(
        """INSERT INTO author_aliases (alias_key, preferred_name) VALUES (?, ?)
           ON CONFLICT(alias_key) DO UPDATE SET preferred_name = excluded.preferred_name""",
        (alias_key(variant), preferred),
    )


def replace_credit(conn: sqlite3.Connection, old: str, preferred: str) -> None:
    conn.execute("UPDATE author_aliases SET preferred_name = ? WHERE preferred_name = ?", (preferred, old))
    remember(conn, old, preferred)


def forget(conn: sqlite3.Connection, variant: str, preferred: str) -> None:
    conn.execute("DELETE FROM author_aliases WHERE alias_key = ? AND preferred_name = ?", (alias_key(variant), preferred))


def _words(value: str) -> tuple[str, ...]:
    text = "".join(char for char in unicodedata.normalize("NFKD", value.casefold())
                   if not unicodedata.category(char).startswith("M"))
    return tuple(re.findall(r"[^\W_]+", text))


def _forms(name: str) -> set[tuple[str, ...]]:
    primary = re.sub(r"\s*\([^()]+\)\s*$", "", name)
    return {_words(name), _words(primary)} - {()}


def _one_edit(left: str, right: str) -> bool:
    if len(left) > len(right):
        left, right = right, left
    if len(left) < 8 or len(right) - len(left) > 1:
        return False
    for index, (first, second) in enumerate(zip(left, right)):
        if first != second:
            left_start = index + 1 if len(left) == len(right) else index
            return left[left_start:] == right[index + 1:]
    return len(right) - len(left) == 1


def _rank(left: tuple[str, ...], right: tuple[str, ...]) -> int:
    compact_left, compact_right = "".join(left), "".join(right)
    if compact_left == compact_right:
        return 1
    if _one_edit(compact_left, compact_right):
        return 2
    for short, long in ((left, right), (right, left)):
        if len(short) == 1 and len(long) > 1 and len(short[0]) >= 4 and short[0] == long[-1]:
            return 3
    return 4


def matches(conn: sqlite3.Connection, name: str | None, existing: list[str] | None = None) -> list[AuthorMatch]:
    if not name or not (forms := _forms(name)):
        return []
    saved = conn.execute("SELECT preferred_name FROM author_aliases WHERE alias_key = ?", (alias_key(name),)).fetchone()
    remembered = saved[0] if saved else None
    existing = credits(conn) if existing is None else existing
    if name == remembered:
        return []
    ranked = []
    for credit in existing:
        if credit in (name, remembered):
            continue
        score = min((_rank(form, other) for form in forms for other in _forms(credit)), default=4)
        if score < 4:
            ranked.append((score, credit.casefold(), credit))
    result = [AuthorMatch(name=remembered, remembered=True)] if remembered else []
    result.extend(AuthorMatch(name=credit) for _, _, credit in sorted(ranked)[:8])
    return result
