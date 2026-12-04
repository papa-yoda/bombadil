from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

Status = Literal["TBR", "Up Next", "Reading", "Paused", "Finished", "DNF"]
ItemType = Literal["Book", "Essay", "Comic", "Poem"]
Format = Literal["Physical", "eBook", "Audiobook"]


class BookBase(BaseModel):
    title: str
    author: Optional[str] = None
    item_type: Optional[ItemType] = None
    source_url: Optional[str] = None
    isbn: Optional[str] = None
    year_published: Optional[int] = None
    pages: Optional[int] = None
    status: Status = "TBR"
    rating: Optional[int] = Field(None, ge=1, le=5)
    format: Optional[Format] = None
    date_started: Optional[date] = None
    date_finished: Optional[date] = None
    notes: Optional[str] = None
    edition: Optional[str] = None
    goodreads_url: Optional[str] = None
    cover_url: Optional[str] = None
    current_page: Optional[int] = None
    progress: Optional[float] = None
    genres: list[str] = []
    lists: list[str] = []


class BookCreate(BookBase):
    author_variant: str | None = None


class AuthorCreditReview(BaseModel):
    author: str
    book_ids: list[int] = Field(min_length=2)


class AuthorChoice(BaseModel):
    incoming: str
    preferred: str | None


class AuthorMatch(BaseModel):
    name: str
    remembered: bool = False


class BookUpdate(BaseModel):
    title: Optional[str] = None
    author: Optional[str] = None
    item_type: Optional[ItemType] = None
    source_url: Optional[str] = None
    isbn: Optional[str] = None
    year_published: Optional[int] = None
    pages: Optional[int] = None
    status: Optional[Status] = None
    rating: Optional[int] = Field(None, ge=1, le=5)
    format: Optional[Format] = None
    date_started: Optional[date] = None
    date_finished: Optional[date] = None
    notes: Optional[str] = None
    edition: Optional[str] = None
    goodreads_url: Optional[str] = None
    cover_url: Optional[str] = None
    current_page: Optional[int] = None
    progress: Optional[float] = None
    genres: Optional[list[str]] = None
    lists: Optional[list[str]] = None
    author_review: AuthorCreditReview | None = None
    author_variant: str | None = None
    up_next_position: int | None = Field(None, ge=0, strict=True)


class StatusUpdate(BaseModel):
    status: Status
    up_next_position: int | None = Field(None, ge=0, strict=True)


class StoredEbook(BaseModel):
    id: str
    filename: str
    size_bytes: int


class BookResponse(BookBase):
    id: int
    calibre_id: Optional[int] = None
    ebook_storage: Literal["builtin", "calibre"] = "calibre"
    stored_ebook: StoredEbook | None = None
    ebook_library_available: bool = False
    internal_formats: list[str] = []
    file_sync: dict[str,str] = {}
    calibre_formats: list[str] = []
    calibre_cover_url: Optional[str] = None
    sort_order: int = 0
    created_at: datetime
    updated_at: datetime


class OpenLibraryResult(BaseModel):
    title: str
    subtitle: Optional[str] = None
    author: Optional[str] = None
    isbn: Optional[str] = None
    year: Optional[int] = None
    pages: Optional[int] = None
    genres: list[str] = []
    cover_url: Optional[str] = None
    ol_key: Optional[str] = None


class CoverResult(BaseModel):
    url: str
    source: str


class ListResponse(BaseModel):
    id: int
    name: str
    book_count: int


class ListCreate(BaseModel):
    name: str


class StatsOverview(BaseModel):
    total: int
    by_status: dict[str, int]
    total_pages: int
    total_finished: int
    avg_rating: Optional[float] = None


class StatsByMonth(BaseModel):
    month: str
    books: int
    pages: int


class StatsByGenre(BaseModel):
    genre: str
    count: int


class StatsReadingPace(BaseModel):
    avg_days_to_finish: Optional[float] = None
    fastest_book: Optional[str] = None
    slowest_book: Optional[str] = None


class BulkBookItem(BaseModel):
    title: str
    author: Optional[str] = None
    item_type: Optional[ItemType] = None
    source_url: Optional[str] = None
    lists: list[str] = []
    status: Optional[Status] = None
    author_choice: AuthorChoice | None = None


class BulkAddRequest(BaseModel):
    books: list[BulkBookItem]
    review_authors: bool = False


class BulkBookResult(BaseModel):
    title: str
    action: Literal["created", "updated", "failed", "needs_author_review"]
    book_id: Optional[int] = None
    enriched: bool = False
    error: Optional[str] = None
    incoming_author: str | None = None
    author_matches: list[AuthorMatch] | None = None


class BulkAddResponse(BaseModel):
    results: list[BulkBookResult]
    created: int
    updated: int
    failed: int
    needs_author_review: int = 0


class KoSyncUserCreate(BaseModel):
    username: str
    password: str


class KoSyncMetadata(BaseModel):
    title: Optional[str] = None
    filename: Optional[str] = None


class KoSyncProgressUpdate(BaseModel):
    document: str
    progress: str
    percentage: float = Field(ge=0, le=1)
    device: Optional[str] = None
    device_id: Optional[str] = None
    metadata: Optional[KoSyncMetadata] = None


class KoSyncProgressResponse(BaseModel):
    document: str
    progress: str
    percentage: float
    device: Optional[str] = None
    device_id: Optional[str] = None
    timestamp: Optional[int] = None


class KoSyncDocumentInfo(BaseModel):
    document: str
    book_id: Optional[int] = None
    book_title: Optional[str] = None
    book_status: Optional[Status] = None
    title: Optional[str] = None
    filename: Optional[str] = None
    progress: Optional[str] = None
    percentage: Optional[float] = None
    device: Optional[str] = None
    updated_at: Optional[str] = None
    meets_completion_threshold: bool = False


class HighlightInput(BaseModel):
    quote: str = Field(min_length=1)
    note: str | None = None
    location: str | None = None
    source_url: str | None = None


class Highlight(HighlightInput):
    id: int
    source: Literal["manual", "koreader"]
    created_at: datetime


class KoSyncAddItem(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    status: Literal["Reading", "Finished"] = "Reading"


class KoSyncInboxDismissal(BaseModel):
    dismissed: bool
