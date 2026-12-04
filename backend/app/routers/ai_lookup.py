from __future__ import annotations

import json
import sqlite3
from dataclasses import asdict, replace
from typing import NamedTuple
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr, field_validator

from app.database import DEFAULT_AI_MODEL, get_db
from app.models import AuthorMatch, BookCreate, BookResponse
from app.routers.books import _fetch_book, _remember_author_choice, create_book
from app.services import author_names
from app.services.ai_lookup import (
    DEFAULT_PROMPT, SIMILAR_BOOKS_PROMPT, LookupCandidate, local_url, lookup, normalize_words, test_configuration,
)

from app.services.ai_adapters import (
    Capabilities, ProviderConnection, ProviderProtocol, SearchMode, inspect_capabilities, installed_models, known_capabilities,
)


def _same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc.lower() != request.headers.get("host", "").lower():
        raise HTTPException(403, "Open AI Integration from the reading tracker.")


router = APIRouter(prefix="/api/ai", tags=["AI lookup"], dependencies=[Depends(_same_origin)])


class PublicProvider(BaseModel):
    id: int
    name: str
    base_url: str
    protocol: ProviderProtocol
    model: str
    key_configured: bool
    thinking_level: str | None = None
    search_mode: SearchMode = "off"
    max_output_tokens: int | None = None
    verified: bool
    capabilities: Capabilities


class ProviderUpdate(BaseModel):
    id: int | None = Field(None, gt=0)
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=1, max_length=500)
    protocol: ProviderProtocol = "compatible"
    model: str = Field("", max_length=160)
    api_key: SecretStr | None = None
    clear_key: bool = False
    verify: bool = False
    thinking_level: str | None = Field(None, pattern=r"^[a-z][a-z0-9_-]{0,23}$")
    search_mode: SearchMode = "off"
    max_output_tokens: int | None = Field(None, gt=0, le=1_000_000)


class ProviderSave(ProviderUpdate):
    enable: bool = False


class ProviderRemoval(BaseModel):
    id: int = Field(gt=0)


class LookupSettings(BaseModel):
    enabled: bool
    active_provider_id: int | None
    lookup_provider_id: int | None
    similar_provider_id: int | None
    providers: list[PublicProvider]
    default_ollama_url: str
    prompt: str
    default_prompt: str = DEFAULT_PROMPT
    similar_prompt: str
    default_similar_prompt: str = SIMILAR_BOOKS_PROMPT


class SavedProviderSettings(LookupSettings):
    saved_provider_id: int


class SettingsUpdate(BaseModel):
    enabled: bool | None = None
    active_provider_id: int | None = Field(None, gt=0)
    lookup_provider_id: int | None = Field(None, gt=0)
    similar_provider_id: int | None = Field(None, gt=0)
    prompt: str | None = Field(None, max_length=6000)
    similar_prompt: str | None = Field(None, max_length=6000)


class LookupRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2048)
    local_only: bool = False

    @field_validator("query")
    @classmethod
    def trim_query(cls, query: str) -> str:
        if not query.strip():
            raise ValueError("Enter a title, link or clue.")
        return query.strip()


class SimilarBooksRequest(BaseModel):
    book_id: int = Field(gt=0)


class RecommendationImport(BaseModel):
    book: BookResponse
    already_added: bool



class StoredSettings(NamedTuple):
    enabled: bool
    active_provider_id: int | None
    lookup_provider_id: int | None
    similar_provider_id: int | None
    prompt: str | None
    similar_prompt: str | None


def _settings(conn: sqlite3.Connection) -> StoredSettings:
    row = conn.execute(
        """SELECT enabled, active_provider_id, lookup_provider_id, similar_provider_id, prompt, similar_prompt
           FROM ai_lookup_settings WHERE id = 1"""
    ).fetchone()
    if row:
        return StoredSettings(
            bool(row["enabled"]), row["active_provider_id"], row["lookup_provider_id"], row["similar_provider_id"],
            row["prompt"], row["similar_prompt"],
        )
    return StoredSettings(False, None, None, None, None, None)


PROVIDERS_QUERY = """SELECT p.*, o.thinking_level, o.search_mode, o.max_output_tokens
    FROM ai_providers p LEFT JOIN ai_provider_options o ON o.provider_id = p.id"""


def _provider_row(conn: sqlite3.Connection, provider_id: int | None) -> sqlite3.Row:
    if provider_id is None:
        raise HTTPException(409, "Add a model provider to enable AI Integration.")
    row = conn.execute(PROVIDERS_QUERY + " WHERE p.id = ?", (provider_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Model provider not found.")
    return row


def _effective_protocol(address: str, protocol: ProviderProtocol) -> ProviderProtocol:
    if protocol == "compatible" and address.rstrip("/") in ("https://api.openai.com", "https://api.openai.com/v1"):
        return "responses"
    return protocol


def _connection(row: sqlite3.Row) -> ProviderConnection:
    address = row["base_url"] or local_url()
    return ProviderConnection(
        address, _effective_protocol(address, row["protocol"]), row["model"], row["api_key"],
        row["thinking_level"], row["search_mode"] or "off", row["max_output_tokens"],
    )


def _public_settings(conn: sqlite3.Connection) -> LookupSettings:
    settings = _settings(conn)
    providers = [
        PublicProvider(
            id=row["id"], name=row["name"], base_url=row["base_url"] or local_url(),
            protocol=_connection(row).protocol, model=row["model"], key_configured=bool(row["api_key"]),
            thinking_level=row["thinking_level"], search_mode=row["search_mode"] or "off",
            max_output_tokens=row["max_output_tokens"], verified=bool(row["verified"]), capabilities=known_capabilities(_connection(row)),
        )
        for row in conn.execute(PROVIDERS_QUERY + " ORDER BY p.id")
    ]
    return LookupSettings(
        enabled=settings.enabled,
        active_provider_id=settings.active_provider_id, providers=providers,
        lookup_provider_id=settings.lookup_provider_id, similar_provider_id=settings.similar_provider_id,
        default_ollama_url=local_url(), prompt=settings.prompt or DEFAULT_PROMPT,
        similar_prompt=settings.similar_prompt or SIMILAR_BOOKS_PROMPT,
    )


def _key(new: SecretStr | None, saved: str | None) -> str | None:
    if new is None:
        return saved
    key = new.get_secret_value().strip()
    if key and (len(key) > 500 or any(not 33 <= ord(char) <= 126 for char in key)):
        raise HTTPException(400, "Enter a valid API key.")
    return key or saved


@router.get("/status")
def get_status(conn: sqlite3.Connection = Depends(get_db)):
    return {"enabled": _settings(conn).enabled}


@router.get("/settings", response_model=LookupSettings)
def get_settings(conn: sqlite3.Connection = Depends(get_db)):
    return _public_settings(conn)


def _prompt_override(value: str | None, default: str) -> str | None:
    prompt = (value or "").strip()
    return prompt if prompt and prompt != default else None


@router.put("/settings", response_model=LookupSettings)
def save_settings(data: SettingsUpdate, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("BEGIN IMMEDIATE")
    _write_settings(conn, data)
    conn.commit()
    return _public_settings(conn)


def _write_settings(conn: sqlite3.Connection, data: SettingsUpdate) -> None:
    saved = _settings(conn)
    provider_id = data.active_provider_id or saved.active_provider_id
    enabled = saved.enabled if data.enabled is None else data.enabled
    if enabled and provider_id is None:
        raise HTTPException(409, "Add a model provider to enable AI Integration.")
    provider = _provider_row(conn, provider_id) if provider_id is not None else None
    if enabled and not saved.enabled and provider is not None and not provider["verified"]:
        raise HTTPException(409, "Test the default model provider before enabling AI Integration.")
    lookup_provider_id = data.lookup_provider_id if "lookup_provider_id" in data.model_fields_set else saved.lookup_provider_id
    similar_provider_id = data.similar_provider_id if "similar_provider_id" in data.model_fields_set else saved.similar_provider_id
    for override in (lookup_provider_id, similar_provider_id):
        if override is not None and override != provider_id:
            _provider_row(conn, override)
    prompt = saved.prompt
    if "prompt" in data.model_fields_set:
        prompt = _prompt_override(data.prompt, DEFAULT_PROMPT)
    similar_prompt = saved.similar_prompt
    if "similar_prompt" in data.model_fields_set:
        similar_prompt = _prompt_override(data.similar_prompt, SIMILAR_BOOKS_PROMPT)
    conn.execute(
        """INSERT INTO ai_lookup_settings (
               id, model, web_search, prompt, similar_prompt, active_provider_id,
               lookup_provider_id, similar_provider_id, enabled
           ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET model = excluded.model, web_search = excluded.web_search,
             prompt = excluded.prompt, similar_prompt = excluded.similar_prompt,
             active_provider_id = excluded.active_provider_id, lookup_provider_id = excluded.lookup_provider_id,
             similar_provider_id = excluded.similar_provider_id, enabled = excluded.enabled""",
        (provider["model"] if provider else DEFAULT_AI_MODEL, provider is not None and provider["search_mode"] == "provider",
         prompt, similar_prompt, provider_id, lookup_provider_id, similar_provider_id, enabled),
    )


def _provider_draft(data: ProviderUpdate, conn: sqlite3.Connection) -> ProviderConnection:
    address = data.base_url.strip().rstrip("/")
    try:
        parsed = urlsplit(address)
        port = parsed.port
    except ValueError:
        raise HTTPException(400, "Enter a valid provider base URL.") from None
    if (parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None
            or parsed.query or parsed.fragment or any(char.isspace() or not char.isprintable() for char in address)
            or "\\" in address or port == 0):
        raise HTTPException(400, "Enter an HTTP or HTTPS base URL without credentials, a query, or a fragment.")
    previous = _connection(_provider_row(conn, data.id)) if data.id else None
    protocol = _effective_protocol(address, data.protocol)
    saved_key = previous.api_key if previous and (previous.base_url, previous.protocol) == (address, protocol) else None
    key = None if data.clear_key else _key(data.api_key, saved_key)
    model = data.model.strip()
    options = {
        field: getattr(previous, field) if previous and field not in data.model_fields_set else getattr(data, field)
        for field in ("thinking_level", "search_mode", "max_output_tokens")
    }
    return ProviderConnection(address, protocol, model, key, **options)


def _require_search_key(provider: ProviderConnection) -> None:
    if provider.search_mode == "provider" and not provider.api_key:
        raise HTTPException(400, "Enter a provider API key to use its web search.")


def _save_options(conn: sqlite3.Connection, provider_id: int, provider: ProviderConnection) -> None:
    conn.execute(
        """INSERT INTO ai_provider_options (provider_id, thinking_level, search_mode, max_output_tokens)
           VALUES (?, ?, ?, ?) ON CONFLICT(provider_id) DO UPDATE SET thinking_level=excluded.thinking_level,
           search_mode=excluded.search_mode, max_output_tokens=excluded.max_output_tokens""",
        (provider_id, provider.thinking_level, provider.search_mode, provider.max_output_tokens),
    )


async def _validate_options(
    client: httpx.AsyncClient, provider: ProviderConnection, previous: ProviderConnection | None = None,
) -> None:
    unchanged_model = previous and (provider.protocol, provider.base_url, provider.model) == (
        previous.protocol, previous.base_url, previous.model,
    )
    if provider.protocol in ("claude", "gemini") and not provider.api_key:
        raise HTTPException(400, "Enter the provider API key.")
    unchanged_thinking = unchanged_model and previous.thinking_level == provider.thinking_level
    unchanged_search = unchanged_model and previous.search_mode == provider.search_mode
    unchanged_limit = unchanged_model and previous.max_output_tokens == provider.max_output_tokens
    caps = known_capabilities(provider)
    if (
        provider.protocol in ("native", "claude", "gemini") and provider.thinking_level and not unchanged_thinking
        or provider.protocol in ("claude", "gemini") and (
            provider.search_mode == "provider" and not unchanged_search
            or provider.max_output_tokens is not None and not unchanged_limit
        )
    ):
        caps = await inspect_capabilities(client, provider)
    if provider.thinking_level and not unchanged_thinking and provider.thinking_level not in caps.thinking_levels:
        raise HTTPException(400, "Choose a thinking level supported by this model, or use Model default.")
    if provider.search_mode == "provider" and not unchanged_search and not caps.provider_search:
        raise HTTPException(400, "This model does not support provider web search. Turn web search off.")
    if provider.max_output_tokens and caps.max_output_tokens and provider.max_output_tokens > caps.max_output_tokens:
        raise HTTPException(400, f"This model allows up to {caps.max_output_tokens:,} output tokens.")


@router.post("/providers", response_model=SavedProviderSettings)
async def save_provider(data: ProviderSave, conn: sqlite3.Connection = Depends(get_db)):
    provider = _provider_draft(data, conn)
    name = data.name.strip()
    if not name or not provider.model:
        raise HTTPException(400, "Enter a provider name and model.")
    previous = _connection(_provider_row(conn, data.id)) if data.id else None
    _require_search_key(provider)
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        await _validate_options(client, provider, previous)
        if data.verify:
            await test_configuration(client, provider)
    conn.execute("BEGIN IMMEDIATE")
    current = _provider_row(conn, data.id) if data.id else None
    verified = data.verify or (current is not None and bool(current["verified"]) and provider == _connection(current))
    address = None if not verified and data.id == 1 and provider.base_url == local_url() and not provider.api_key else provider.base_url
    values = (name, address, provider.protocol, provider.model, provider.api_key, verified)
    if data.id:
        updated = conn.execute(
            "UPDATE ai_providers SET name=?, base_url=?, protocol=?, model=?, api_key=?, verified=? WHERE id=?", (*values, data.id),
        )
        if updated.rowcount == 0:
            raise HTTPException(404, "Model provider not found.")
    else:
        data.id = conn.execute(
            "INSERT INTO ai_providers (name, base_url, protocol, model, api_key, verified) VALUES (?, ?, ?, ?, ?, ?)", values,
        ).lastrowid
    _save_options(conn, data.id, provider)
    conn.execute(
        "UPDATE ai_lookup_settings SET active_provider_id = ?, model = ?, web_search = ? WHERE active_provider_id IS NULL",
        (data.id, provider.model, provider.search_mode == "provider"),
    )
    if data.enable:
        _write_settings(conn, SettingsUpdate(enabled=True, active_provider_id=data.id))
    conn.commit()
    return SavedProviderSettings(**_public_settings(conn).model_dump(), saved_provider_id=data.id)


@router.post("/provider-models", response_model=list[str])
async def provider_models(data: ProviderUpdate, conn: sqlite3.Connection = Depends(get_db)):
    provider = _provider_draft(data, conn)
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        return await installed_models(client, provider)


@router.post("/remove-provider", response_model=LookupSettings)
def remove_provider(data: ProviderRemoval, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("BEGIN IMMEDIATE")
    saved = _settings(conn)
    if saved.active_provider_id == data.id:
        replacement = conn.execute(PROVIDERS_QUERY + " WHERE p.id <> ? ORDER BY p.id LIMIT 1", (data.id,)).fetchone()
        if replacement is None and saved.enabled:
            raise HTTPException(409, "Keep at least one model provider while AI Integration is enabled.")
        conn.execute(
            "UPDATE ai_lookup_settings SET active_provider_id = ?, model = ?, web_search = ? WHERE id = 1",
            (replacement["id"] if replacement else None, replacement["model"] if replacement else DEFAULT_AI_MODEL,
             replacement is not None and replacement["search_mode"] == "provider"),
        )
    conn.execute("DELETE FROM ai_providers WHERE id = ?", (data.id,))
    conn.commit()
    return _public_settings(conn)


@router.post("/provider-capabilities")
async def provider_capabilities(data: ProviderUpdate, conn: sqlite3.Connection = Depends(get_db)):
    provider = _provider_draft(data, conn)
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        return asdict(await inspect_capabilities(client, provider))


@router.post("/test-provider")
async def test_provider(data: ProviderUpdate, conn: sqlite3.Connection = Depends(get_db)):
    provider = _provider_draft(data, conn)
    if not provider.model:
        raise HTTPException(400, "Choose a model first.")
    previous = _connection(_provider_row(conn, data.id)) if data.id else None
    _require_search_key(provider)
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        await _validate_options(client, provider, previous)
        await test_configuration(client, provider)
    return {"status": "ok"}


def _require_enabled(settings: StoredSettings) -> None:
    if not settings.enabled:
        raise HTTPException(409, "Enable AI Integration in Settings to use this feature.")


class CandidateWithAuthorMatches(LookupCandidate):
    author_matches: list[AuthorMatch]


class RecommendationChoice(LookupCandidate):
    author_variant: str | None = None


def _with_author_matches(conn: sqlite3.Connection, candidates: list[LookupCandidate]) -> list[CandidateWithAuthorMatches]:
    existing = author_names.credits(conn)
    return [
        CandidateWithAuthorMatches(
            **candidate.model_dump(), author_matches=author_names.matches(conn, candidate.author, existing),
        )
        for candidate in candidates
    ]


@router.post("/lookup", response_model=list[CandidateWithAuthorMatches])
async def lookup_item(data: LookupRequest, conn: sqlite3.Connection = Depends(get_db)):
    settings = _settings(conn)
    _require_enabled(settings)
    provider = _connection(_provider_row(conn, settings.lookup_provider_id or settings.active_provider_id))
    if data.local_only:
        provider = replace(provider, search_mode="off")
    candidates = await _run_lookup(provider, data.query, prompt=settings.prompt or DEFAULT_PROMPT)
    return _with_author_matches(conn, candidates)


@router.post("/similar", response_model=list[CandidateWithAuthorMatches])
async def similar_books(data: SimilarBooksRequest, conn: sqlite3.Connection = Depends(get_db)):
    book = _fetch_book(conn, data.book_id)
    seed = {
        "title": book["title"], "author": book["author"], "item_type": book["item_type"],
        "year": book["year_published"], "genres": book["genres"],
    }
    medium = {"Comic": "comics", "Essay": "essays", "Poem": "poems"}.get(book["item_type"], "books")
    query = f'Similar {medium} to {book["title"]}'
    if book["author"]:
        query += f' by {book["author"]}'
    settings = _settings(conn)
    _require_enabled(settings)
    provider = _connection(_provider_row(conn, settings.similar_provider_id or settings.active_provider_id))
    candidates = await _run_lookup(
        provider, json.dumps(seed, ensure_ascii=False),
        prompt=settings.similar_prompt or SIMILAR_BOOKS_PROMPT, search_query=query[:350],
    )
    seen = {normalize_words(book["title"])}
    results = []
    for candidate in candidates:
        identity = normalize_words(candidate.title)
        if identity and identity not in seen:
            seen.add(identity)
            results.append(candidate)
    return _with_author_matches(conn, results)


@router.post("/import-recommendation", response_model=RecommendationImport)
def import_recommendation(data: RecommendationChoice, conn: sqlite3.Connection = Depends(get_db)):
    title = data.title.strip()
    identity = normalize_words(title)
    if not identity:
        raise HTTPException(400, "Enter a title to add this recommendation.")
    author = normalize_words(data.author or "")
    original_author = normalize_words(data.author_variant or "")
    isbn = normalize_words(data.isbn or "").replace(" ", "")

    conn.execute("BEGIN IMMEDIATE")
    _remember_author_choice(conn, data.author_variant, data.author)
    for row in conn.execute("SELECT id, title, author, isbn FROM books ORDER BY id"):
        existing_author = normalize_words(row["author"] or "")
        existing_isbn = normalize_words(row["isbn"] or "").replace(" ", "")
        same_title = normalize_words(row["title"]) == identity
        same_credit = not author or not existing_author or existing_author in {author, original_author}
        if (isbn and isbn == existing_isbn) or (same_title and same_credit):
            conn.commit()
            return RecommendationImport(book=_fetch_book(conn, row["id"]), already_added=True)

    book = create_book(BookCreate(
        title=title, author=data.author, item_type=data.item_type, year_published=data.year,
        isbn=data.isbn, pages=data.pages, edition=data.edition, cover_url=data.cover_url,
        source_url=data.source_url, genres=data.genres, status="TBR",
    ), conn)
    return RecommendationImport(book=book, already_added=False)


async def _run_lookup(
    provider: ProviderConnection, query: str, *, prompt: str, search_query: str | None = None,
) -> list[LookupCandidate]:
    _require_search_key(provider)
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
        return await lookup(
            client, provider, query, prompt=prompt, search_query=search_query,
        )
