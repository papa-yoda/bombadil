from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Query

from app.models import OpenLibraryResult
from app.services.open_library import search_books

router = APIRouter(prefix="/api/search", tags=["search"])


@router.get("", response_model=list[OpenLibraryResult])
async def search_open_library(
    q: str = Query(..., min_length=1),
    author: Optional[str] = Query(None),
):
    results = await search_books(q, author)
    return results
