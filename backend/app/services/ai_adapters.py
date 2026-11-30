from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import quote, urlsplit

import httpx
from fastapi import HTTPException

ProviderProtocol = Literal["native", "compatible", "responses", "claude", "gemini"]
SearchMode = Literal["off", "provider"]


@dataclass(frozen=True)
class ProviderConnection:
    base_url: str
    protocol: ProviderProtocol
    model: str
    api_key: str | None = field(default=None, repr=False)
    thinking_level: str | None = None
    search_mode: SearchMode = "off"
    max_output_tokens: int | None = None

    @property
    def api_url(self) -> str:
        if self.protocol == "gemini":
            return self.base_url if urlsplit(self.base_url).path else f"{self.base_url}/v1beta"
        if self.protocol == "native" or self.base_url.endswith("/v1"):
            return self.base_url
        # Standard endpoints may be configured at the host root or with a custom path.
        return f"{self.base_url}/v1" if not urlsplit(self.base_url).path else self.base_url

    @property
    def headers(self) -> dict[str, str]:
        if self.protocol == "claude":
            return {"anthropic-version": "2023-06-01", **({"x-api-key": self.api_key} if self.api_key else {})}
        if self.protocol == "gemini":
            return {"x-goog-api-key": self.api_key} if self.api_key else {}
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}


async def json_request(client: httpx.AsyncClient, method: str, url: str, **kwargs) -> dict:
    try:
        response = await client.request(method, url, **kwargs)
        response.raise_for_status()
        payload = response.json()
        if isinstance(payload, dict):
            return payload
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status in (401, 403):
            raise HTTPException(400, "The model provider rejected the API key or access to this endpoint.") from None
        if status == 402:
            raise HTTPException(402, "The model provider requires usage credits or a subscription for this account.") from None
        if status == 429:
            raise HTTPException(429, "The model provider is rate-limiting requests. Try again later.") from None
        if status == 404:
            raise HTTPException(400, "The provider endpoint or selected model was not found. Check the base URL and model.") from None
        if status == 400:
            raise HTTPException(400, "The provider rejected this request. Check the API format, model support, and enabled tools.") from None
    except (httpx.RequestError, ValueError):
        pass
    raise HTTPException(502, "The model provider could not complete the request.")


async def installed_models(client: httpx.AsyncClient, provider: ProviderConnection) -> list[str]:
    native = provider.protocol == "native"
    path = "/api/tags" if native else "/models"
    data = await json_request(client, "GET", f"{provider.api_url}{path}", timeout=8, headers=provider.headers)
    key, identifier = ("models", "name") if native else ("data", "id")
    if provider.protocol == "gemini":
        return sorted({
            item["name"].removeprefix("models/") for item in data.get("models", [])
            if isinstance(item, dict) and isinstance(item.get("name"), str)
            and "generateContent" in item.get("supportedGenerationMethods", [])
        })
    return sorted({item[identifier] for item in data.get(key, []) if
                   isinstance(item, dict) and isinstance(item.get(identifier), str)})


@dataclass(frozen=True)
class Capabilities:
    thinking_levels: tuple[str, ...] = ()
    provider_search: bool = False
    max_output_tokens: int | None = None


def known_capabilities(provider: ProviderConnection) -> Capabilities:
    name = provider.model.lower().removeprefix("models/")
    levels: tuple[str, ...] = ()
    standard = ("low", "medium", "high")
    if provider.protocol == "responses":
        if urlsplit(provider.base_url).hostname == "api.openai.com":
            if re.match(r"gpt-6[.-]", name):
                levels = ("low", "medium", "high", "xhigh")
            elif re.match(r"gpt-5\.(?:[2-9]|\d\d)", name) and "-chat" not in name:
                levels = ("off", *standard, "xhigh") if "-pro" not in name else ("medium", "high", "xhigh")
            elif name.startswith("gpt-5.1") and "-chat" not in name:
                levels = ("off", *standard)
            elif re.match(r"gpt-5(?:$|-(?:mini|nano|20\d{2}))", name):
                levels = ("minimal", *standard)
            elif re.match(r"o[134](?:-|$)", name):
                levels = standard
        return Capabilities(levels, provider_search=bool(name) and not name.startswith(("gpt-4.1-nano", "gpt-5-nano")))
    if provider.protocol == "claude":
        if re.match(r"claude-(?:opus|sonnet)-4-[6-9]", name):
            levels = (*standard, "max")
        elif re.match(r"claude-(?:opus|sonnet|haiku)-5", name):
            levels = (*standard, "xhigh", "max")
        elif _claude_budget_model(name):
            levels = ("off", *standard)
        return Capabilities(levels, provider_search=name.startswith("claude-"))
    if provider.protocol == "gemini":
        if name.startswith(("gemini-4-neon", "gemini-4-hydrogen")):
            levels = (*standard, "xhigh")
        elif name.startswith(("gemini-4-", "gemini-3.8")):
            levels = standard
        elif re.match(r"gemini-3(?:\.\d+)?-pro", name):
            levels = ("low", "high")
        elif name.startswith("gemini-3"):
            levels = ("minimal", *standard)
        elif name.startswith("gemini-2.5"):
            levels = standard if "-pro" in name else ("off", *standard)
        return Capabilities(levels, provider_search=name.startswith(("gemini-2.5", "gemini-3", "gemini-4")))
    return Capabilities()


def _claude_budget_model(name: str) -> bool:
    return bool(re.match(r"claude-(?:3-7-sonnet|(?:opus|sonnet)-4(?:$|-(?:[0-5](?:-|$)|20\d{6})))", name))


async def inspect_capabilities(client: httpx.AsyncClient, provider: ProviderConnection) -> Capabilities:
    fallback = known_capabilities(provider)
    if not provider.model:
        return fallback
    if provider.protocol == "native":
        data = await json_request(
            client, "POST", f"{provider.api_url}/api/show", timeout=8,
            headers=provider.headers, json={"model": provider.model},
        )
        thinking = data.get("thinking") or {}
        values = thinking.get("values", [])
        levels = tuple(
            ("on" if value else "off") if isinstance(value, bool) else value
            for value in values if isinstance(value, bool) or (
                isinstance(value, str) and re.fullmatch(r"[a-z][a-z0-9_-]{0,23}", value)
            )
        )
        if values == [False]:
            levels = ()
        if not values and "thinking" in data.get("capabilities", []):
            # Older Ollama servers report support but don't advertise per-model controls.
            levels = ("off", "on")
        return Capabilities(levels)
    if provider.protocol == "claude":
        data = await json_request(client, "GET", f"{provider.api_url}/models/{quote(provider.model, safe='')}",
                                  timeout=8, headers=provider.headers)
        metadata = data.get("capabilities") or {}
        search = ((metadata.get("server_tools") or {}).get("web_search") or {}).get("supported")
        effort = metadata.get("effort") or {}
        levels = tuple(level for level in fallback.thinking_levels if (effort.get(level) or {}).get("supported") is not False)
        limit = data.get("max_tokens")
        return Capabilities(levels, fallback.provider_search if search is None else search,
                            limit if isinstance(limit, int) and limit > 0 else None)
    if provider.protocol == "gemini":
        model = quote(provider.model.removeprefix("models/"), safe="")
        metadata = await json_request(client, "GET", f"{provider.api_url}/models/{model}", timeout=8,
                                      headers=provider.headers)
        levels = () if metadata.get("thinking") is False else fallback.thinking_levels
        limit = metadata.get("outputTokenLimit")
        return Capabilities(levels, fallback.provider_search, limit if isinstance(limit, int) and limit > 0 else None)
    return fallback


@dataclass(frozen=True)
class VendorReply:
    text: str
    sources: list[tuple[str, str, str]]
    truncated: bool = False


async def request_vendor(
    client: httpx.AsyncClient, provider: ProviderConnection, instructions: str, content: str, search: bool,
) -> VendorReply:
    if provider.protocol == "claude":
        return await _request_claude(client, provider, instructions, content, search)
    return await _request_gemini(client, provider, instructions, content, search)


async def _request_claude(
    client: httpx.AsyncClient, provider: ProviderConnection, instructions: str, content: str, search: bool,
) -> VendorReply:
    body = {
        "model": provider.model, "system": instructions,
        "messages": [{"role": "user", "content": content}],
        "max_tokens": provider.max_output_tokens or 8192,
    }
    if level := provider.thinking_level:
        if _claude_budget_model(provider.model.lower()):
            if level == "off":
                body["thinking"] = {"type": "disabled"}
            else:
                budget = {"low": 1024, "medium": 2048, "high": 4096}[level]
                if budget >= body["max_tokens"]:
                    raise HTTPException(400, "Max output tokens must exceed the selected Claude thinking budget.")
                body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        else:
            body["thinking"] = {"type": "adaptive"}
            body["output_config"] = {"effort": level}
    if search:
        body["tools"] = [{"type": "web_search_20250305", "name": "web_search", "max_uses": 3}]
    response = await json_request(client, "POST", f"{provider.api_url}/messages", timeout=90,
                                  headers=provider.headers, json=body)
    blocks = response.get("content") or []
    hits = [
        result for block in blocks if block.get("type") == "web_search_tool_result"
        for result in (block["content"] if isinstance(block.get("content"), list) else [])
    ]
    hits.extend(citation for block in blocks if block.get("type") == "text" for citation in (block.get("citations") or []))
    return VendorReply(
        "\n".join(block["text"] for block in blocks if block.get("type") == "text" and isinstance(block.get("text"), str)),
        [(hit["url"], hit.get("title") or "", hit.get("cited_text") or "") for hit in hits if isinstance(hit.get("url"), str)],
        response.get("stop_reason") == "max_tokens",
    )


async def _request_gemini(
    client: httpx.AsyncClient, provider: ProviderConnection, instructions: str, content: str, search: bool,
) -> VendorReply:
    name = provider.model.removeprefix("models/")
    config = {}
    if provider.max_output_tokens is not None:
        config["maxOutputTokens"] = provider.max_output_tokens
    if level := provider.thinking_level:
        if name.lower().startswith("gemini-2.5"):
            config["thinkingConfig"] = {"thinkingBudget": {"off": 0, "low": 1024, "medium": 4096, "high": 8192}[level]}
        else:
            config["thinkingConfig"] = {"thinkingLevel": level.upper()}
    if not search:
        config["responseMimeType"] = "application/json"
    body = {
        "systemInstruction": {"parts": [{"text": instructions}]},
        "contents": [{"role": "user", "parts": [{"text": content}]}],
        "generationConfig": config,
    }
    if search:
        body["tools"] = [{"googleSearch": {}}]
    response = await json_request(
        client, "POST", f"{provider.api_url}/models/{quote(name, safe='')}:generateContent",
        timeout=90, headers=provider.headers, json=body,
    )
    candidate = next(iter(response.get("candidates") or []), {})
    grounding = candidate.get("groundingMetadata") or {}
    evidence: dict[int, list[str]] = {}
    for support in grounding.get("groundingSupports") or []:
        segment = (support.get("segment") or {}).get("text")
        if isinstance(segment, str):
            for index in support.get("groundingChunkIndices", []):
                evidence.setdefault(index, []).append(segment)
    hits = [chunk.get("web") or {} for chunk in grounding.get("groundingChunks") or []]
    return VendorReply(
        "\n".join(part["text"] for part in (candidate.get("content") or {}).get("parts", [])
                  if not part.get("thought") and isinstance(part.get("text"), str)),
        [(hit["uri"], hit.get("title") or "", " ".join(evidence.get(index, [])))
         for index, hit in enumerate(hits) if isinstance(hit.get("uri"), str)],
        candidate.get("finishReason") == "MAX_TOKENS",
    )
