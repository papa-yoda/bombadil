from __future__ import annotations

import re
import unicodedata

import httpx
from app.services.catalog_matching import catalog_match_rank, search_text

GENRE_MAP: dict[str, str] = {
    "fiction": "Fiction",
    "non-fiction": "Non-Fiction",
    "nonfiction": "Non-Fiction",
    "fantasy": "Fantasy",
    "science fiction": "Science Fiction",
    "sci-fi": "Science Fiction",
    "literary fiction": "Literary Fiction",
    "mystery": "Mystery",
    "thriller": "Thriller",
    "romance": "Romance",
    "horror": "Horror",
    "historical fiction": "Historical Fiction",
    "biography": "Biography",
    "autobiography": "Biography",
    "philosophy": "Philosophy",
    "religion": "Religion",
    "psychology": "Psychology",
    "self-help": "Self-Help",
    "self help": "Self-Help",
    "poetry": "Poetry",
}


def map_genres(subjects: list[str]) -> list[str]:
    if not subjects:
        return []
    genres: list[str] = []
    for subject in subjects:
        lower = subject.lower()
        for keyword, genre in GENRE_MAP.items():
            if keyword in lower and genre not in genres:
                genres.append(genre)
        if len(genres) >= 3:
            break
    return genres[:3]


def _pick_best(docs: list[dict], title: str) -> dict | None:
    if not docs:
        return None
    title_lower = title.lower()
    for doc in docs:
        if doc.get("title", "").lower() == title_lower:
            return doc
    return docs[0]


def _normalized(value: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", value).casefold()))


def _creator_parts(value: str) -> set[str]:
    parts = {_normalized(part) for part in re.split(r"\s*(?:,|&|\band\b)\s*", value) if _normalized(part)}
    named_parts = {part for part in parts if len(part.split()) > 1}
    return named_parts or ({_normalized(value)} if _normalized(value) else set())


def _extract_isbn(doc: dict) -> str | None:
    for candidate in doc.get("isbn", []):
        if len(candidate) == 13:
            return candidate
    isbns = doc.get("isbn", [])
    return isbns[0] if isbns else None


def _cover_url(doc: dict, isbn: str | None) -> str | None:
    cover_i = doc.get("cover_i")
    if cover_i:
        return f"https://covers.openlibrary.org/b/id/{cover_i}-L.jpg"
    if isbn:
        return f"https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg"
    return None


def _doc_to_result(doc: dict) -> dict:
    isbn = _extract_isbn(doc)
    return {
        "title": doc.get("title", ""),
        "subtitle": doc.get("subtitle"),
        "author": (doc.get("author_name") or [None])[0],
        "isbn": isbn,
        "year": doc.get("first_publish_year"),
        "pages": doc.get("number_of_pages_median"),
        "genres": map_genres(doc.get("subject", [])),
        "cover_url": _cover_url(doc, isbn),
        "ol_key": doc.get("key"),
    }


async def search_books(query: str, author: str | None = None, limit: int = 8) -> list[dict]:
    isbn = re.sub(r"[\s-]", "", query.upper())
    is_isbn = bool(re.fullmatch(r"(?:[0-9]{13}|[0-9]{9}[0-9X])", isbn))
    normalized_query = search_text(query)
    if not normalized_query:
        return []

    # Require each word to match bibliographic metadata upstream so unrelated
    # works don't use up the result window before we rank the returned records.
    metadata_query = " AND ".join(
        f'(title:"{word}" OR work_subtitle:"{word}" OR author:"{word}")'
        for word in dict.fromkeys(normalized_query.split())
    )
    params: dict[str, str | int] = {
        **({"isbn": isbn} if is_isbn else {"q": metadata_query}),
        "limit": limit,
        "fields": "title,subtitle,author_name,isbn,first_publish_year,number_of_pages_median,subject,key,cover_i",
    }
    if author:
        params["author"] = author
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get("https://openlibrary.org/search.json", params=params)
        resp.raise_for_status()
        data = resp.json()
    docs = data.get("docs", [])
    if is_isbn:
        return [_doc_to_result(doc) for doc in docs]
    ranked = [
        (catalog_match_rank(normalized_query, doc.get("title") or "", doc.get("author_name") or [],
                            doc.get("subtitle") or ""), doc)
        for doc in docs
    ]
    ranked.sort(key=lambda match: match[0], reverse=True)
    return [_doc_to_result(doc) for rank, doc in ranked if rank]


async def get_best_match(title: str, author: str | None = None) -> dict | None:
    params: dict[str, str | int] = {
        "title": title,
        "limit": 5,
        "fields": "title,author_name,isbn,first_publish_year,number_of_pages_median,subject,key,cover_i",
    }
    if author:
        params["author"] = author
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get("https://openlibrary.org/search.json", params=params)
        resp.raise_for_status()
        data = resp.json()
    doc = _pick_best(data.get("docs", []), title)
    return _doc_to_result(doc) if doc else None


async def find_best_match(
    client: httpx.AsyncClient, title: str, author: str | None = None, isbn: str | None = None,
) -> dict | None:
    """Find a title/creator match, or the exact ISBN when one is known."""
    params: dict[str, str | int] = {
        "limit": 10,
        "fields": "title,author_name,isbn,first_publish_year,number_of_pages_median,subject,key,cover_i",
    }
    if isbn:
        params["isbn"] = re.sub(r"[^\dX]", "", isbn.upper())
    else:
        params["title"] = title
        if author:
            params["author"] = author
    response = await client.get("https://openlibrary.org/search.json", params=params, timeout=6)
    response.raise_for_status()
    docs = response.json().get("docs", [])
    normalized_title = _normalized(title)
    normalized_authors = _creator_parts(author or "")
    normalized_isbn = re.sub(r"[^\dX]", "", (isbn or "").upper())
    exact = []
    for doc in docs:
        if normalized_title and _normalized(doc.get("title", "")) != normalized_title:
            continue
        authors = [_normalized(name) for name in doc.get("author_name", [])]
        if normalized_authors and not any(
            requested == name or f" {requested} " in f" {name} "
            for requested in normalized_authors for name in authors
        ):
            continue
        if normalized_isbn and normalized_isbn not in {
            re.sub(r"[^\dX]", "", value.upper()) for value in doc.get("isbn", [])
        }:
            continue
        exact.append(doc)
    if not exact:
        return None
    exact.sort(key=lambda doc: (
        bool(doc.get("cover_i")), bool(doc.get("isbn")), bool(doc.get("number_of_pages_median")),
    ), reverse=True)
    result = _doc_to_result(exact[0])
    if normalized_isbn:
        result["isbn"] = normalized_isbn
        result["cover_url"] = f"https://covers.openlibrary.org/b/isbn/{normalized_isbn}-L.jpg"
    result["source_url"] = f"https://openlibrary.org{result['ol_key']}" if result.get("ol_key") else None
    result["cover_quality"] = 5 if result.get("cover_url") else 0
    return result


async def search_covers(query: str, isbn: str | None = None) -> list[dict]:
    search_term = f"isbn:{isbn}" if isbn else query
    params: dict[str, str | int] = {
        "q": search_term,
        "limit": 12,
        "fields": "cover_i,isbn,title",
    }
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get("https://openlibrary.org/search.json", params=params)
        resp.raise_for_status()
        data = resp.json()
    covers: list[dict] = []
    seen: set[str] = set()
    for doc in data.get("docs", []):
        url = _cover_url(doc, _extract_isbn(doc))
        if url and url not in seen:
            seen.add(url)
            covers.append({"url": url, "source": "openlibrary"})
    return covers
