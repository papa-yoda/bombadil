from __future__ import annotations

import re
import unicodedata

import httpx


def _upgrade_thumbnail(url: str) -> str:
    url = url.replace("zoom=1", "zoom=3")
    url = url.replace("&edge=curl", "")
    url = url.replace("http://", "https://")
    return url


def _normalized(value: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", value).casefold()))


def _creator_parts(value: str) -> set[str]:
    parts = {_normalized(part) for part in re.split(r"\s*(?:,|&|\band\b)\s*", value) if _normalized(part)}
    named_parts = {part for part in parts if len(part.split()) > 1}
    return named_parts or ({_normalized(value)} if _normalized(value) else set())


def _isbn(volume: dict) -> str | None:
    identifiers = (volume.get("industryIdentifiers") or [])
    for kind in ("ISBN_13", "ISBN_10"):
        for identifier in identifiers:
            value = re.sub(r"[^\dX]", "", str(identifier.get("identifier", "")).upper())
            if identifier.get("type") == kind and (re.fullmatch(r"(?:978|979)\d{10}", value) or re.fullmatch(r"\d{9}[\dX]", value)):
                return value
    return None


def _genres(categories: list[str]) -> list[str]:
    known = {
        "fiction": "Fiction", "nonfiction": "Non-Fiction", "non-fiction": "Non-Fiction",
        "fantasy": "Fantasy", "science fiction": "Science Fiction", "literary fiction": "Literary Fiction",
        "mystery": "Mystery", "thriller": "Thriller", "romance": "Romance", "horror": "Horror",
        "historical fiction": "Historical Fiction", "biography": "Biography", "autobiography": "Biography",
        "philosophy": "Philosophy", "religion": "Religion", "psychology": "Psychology",
        "science": "Science", "self-help": "Self-Help", "self help": "Self-Help", "poetry": "Poetry",
    }
    result: list[str] = []
    for category in categories:
        normalized = _normalized(category)
        phrase = f" {normalized} "
        specific_fiction = {
            "science fiction": "Science Fiction",
            "literary fiction": "Literary Fiction",
            "historical fiction": "Historical Fiction",
        }
        matched_specific = [
            genre for label, genre in specific_fiction.items()
            if f" {_normalized(label)} " in phrase
        ]
        if matched_specific:
            result.extend(genre for genre in matched_specific if genre not in result)
            continue
        for label, genre in known.items():
            if _normalized(label) in normalized and genre not in result:
                result.append(genre)
    return result


def _best_image(links: dict) -> str | None:
    for size in ("extraLarge", "large", "medium", "thumbnail", "small", "smallThumbnail"):
        if url := links.get(size):
            return _upgrade_thumbnail(url)
    return None


def _image_quality(links: dict) -> int:
    for quality, size in enumerate(("smallThumbnail", "small", "thumbnail", "medium", "large", "extraLarge"), 1):
        if links.get(size):
            return quality
    return 0


async def search_metadata(
    client: httpx.AsyncClient, title: str, author: str | None = None, isbn: str | None = None,
) -> dict | None:
    """Find a matching Google Books edition and return its metadata and largest available cover."""
    isbn_query = re.sub(r"[^\dX]", "", isbn.upper()) if isbn else None
    query = f"isbn:{isbn_query}" if isbn_query else f"intitle:{title}" + (f" inauthor:{author}" if author else "")
    response = await client.get(
        "https://www.googleapis.com/books/v1/volumes",
        params={
            "q": query, "maxResults": 10,
            "fields": "items(id,volumeInfo(title,authors,publishedDate,pageCount,categories,industryIdentifiers,imageLinks,infoLink,canonicalVolumeLink))",
        },
        timeout=5,
    )
    response.raise_for_status()
    for item in response.json().get("items", []):
        info = item.get("volumeInfo") or {}
        identifiers = [re.sub(r"[^\dX]", "", str(entry.get("identifier", "")).upper()) for entry in info.get("industryIdentifiers", [])]
        if isbn_query and isbn_query not in identifiers:
            continue
        if title and _normalized(info.get("title", "")) != _normalized(title):
            continue
        authors = info.get("authors") or []
        requested_authors = _creator_parts(author or "")
        if requested_authors and not any(
            requested == _normalized(person) or f" {requested} " in f" {_normalized(person)} "
            for requested in requested_authors for person in authors
        ):
            continue
        links = info.get("imageLinks") or {}
        cover_url = _best_image(links)
        if not any(links.get(size) for size in ("extraLarge", "large", "medium")):
            volume_id = item.get("id")
            if isinstance(volume_id, str) and volume_id.isascii() and volume_id.replace("-", "").replace("_", "").isalnum():
                volume = await client.get(
                    f"https://www.googleapis.com/books/v1/volumes/{volume_id}",
                    params={"fields": "volumeInfo/imageLinks"}, timeout=5,
                )
                if volume.is_success:
                    links = volume.json().get("volumeInfo", {}).get("imageLinks") or links
                    cover_url = _best_image(links)
        published = str(info.get("publishedDate", ""))
        year_match = re.match(r"^(\d{4})", published)
        return {
            "title": info.get("title"),
            "author": ", ".join(authors) or None,
            "isbn": _isbn(info),
            "matched_isbn": isbn_query or _isbn(info),
            "year": int(year_match[1]) if year_match else None,
            "pages": info.get("pageCount") if isinstance(info.get("pageCount"), int) and info["pageCount"] > 0 else None,
            "genres": _genres(info.get("categories") or []),
            "cover_url": cover_url,
            "cover_quality": _image_quality(links),
            "source_url": info.get("infoLink") or info.get("canonicalVolumeLink"),
        }
    return None


async def large_edition_cover(client: httpx.AsyncClient, isbn: str) -> str | None:
    """Return the largest image Google Books lists for the exact ISBN."""
    edition = await search_metadata(client, "", isbn=isbn)
    return edition.get("cover_url") if edition else None


async def search_covers(query: str, isbn: str | None = None) -> list[dict]:
    search_term = f"isbn:{isbn}" if isbn else query
    params = {"q": search_term, "maxResults": 12, "fields": "items(volumeInfo/imageLinks)"}
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(
            "https://www.googleapis.com/books/v1/volumes", params=params
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
    covers: list[dict] = []
    seen: set[str] = set()
    for item in data.get("items", []):
        links = item.get("volumeInfo", {}).get("imageLinks", {})
        raw = links.get("thumbnail") or links.get("smallThumbnail")
        if not raw:
            continue
        url = _upgrade_thumbnail(raw)
        if url not in seen:
            seen.add(url)
            covers.append({"url": url, "source": "google"})
    return covers
