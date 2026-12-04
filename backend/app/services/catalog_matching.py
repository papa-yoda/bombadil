from __future__ import annotations

import unicodedata
from collections.abc import Iterable


def search_text(value: str) -> str:
    plain = "".join(
        char for char in unicodedata.normalize("NFKD", value)
        if not "\u0300" <= char <= "\u036f"
    )
    text = unicodedata.normalize("NFKC", plain).casefold()
    words = "".join(char if unicodedata.category(char)[0] in "LMN" else " " for char in text)
    return " ".join(words.split())


def catalog_match_rank(query: str, title: str, authors: Iterable[str], subtitle: str = "") -> int:
    if not query:
        return 0
    title = search_text(title)
    full_title = f"{title} {search_text(subtitle)}".strip()
    title_words = set(full_title.split())
    author_words = set(search_text(" ".join(authors)).split())
    words = set(query.split())
    if not title or not words <= title_words | author_words:
        return 0
    if query in (title, full_title):
        return 3
    if words & title_words and words & author_words and not words <= title_words:
        return 2
    return 1
