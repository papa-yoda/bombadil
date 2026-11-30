from __future__ import annotations

import httpx


async def search_covers(query: str, isbn: str | None = None) -> list[dict]:
    """Query the Longitood bookcover API. Returns at most one high-res cover."""
    covers: list[dict] = []
    async with httpx.AsyncClient(timeout=10) as client:
        # Try ISBN first (most reliable)
        if isbn:
            resp = await client.get(f"https://bookcover.longitood.com/bookcover/{isbn}")
            if resp.status_code == 200:
                data = resp.json()
                url = data.get("url")
                if url:
                    covers.append({"url": url, "source": "longitood"})

        # Also try title-based search (may return a different cover)
        if query:
            parts = query.rsplit(" ", 1) if " " in query else (query, "")
            params: dict[str, str] = {"book_title": parts[0]}
            if len(parts) > 1 and parts[1]:
                params["author_name"] = parts[1]
            resp = await client.get(
                "https://bookcover.longitood.com/bookcover", params=params
            )
            if resp.status_code == 200:
                data = resp.json()
                url = data.get("url")
                if url and not any(c["url"] == url for c in covers):
                    covers.append({"url": url, "source": "longitood"})
    return covers
