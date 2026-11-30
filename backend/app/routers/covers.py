from __future__ import annotations

import asyncio

from fastapi import APIRouter, Query

from app.models import CoverResult
from app.services import google_books, longitood, open_library

router = APIRouter(prefix="/api/covers", tags=["covers"])


@router.get("/search", response_model=list[CoverResult])
async def search_covers(
    q: str = Query(..., min_length=1),
    isbn: str | None = Query(None),
):
    results = await asyncio.gather(
        longitood.search_covers(q, isbn),
        google_books.search_covers(q, isbn),
        open_library.search_covers(q, isbn),
        return_exceptions=True,
    )
    covers: list[dict] = []
    seen: set[str] = set()
    for batch in results:
        if isinstance(batch, BaseException):
            continue
        for cover in batch:
            if cover["url"] not in seen:
                seen.add(cover["url"])
                covers.append(cover)
    return covers
