import {
  AiLookupCandidate,
  AiLookupSettings,
  AuthorMatch,
  Book,
  AiCapabilities,
  AiProvider,
  Highlight,
  HighlightInput,
  ItemType,
  ListItem,
  OpenLibraryResult,
  RatingDistribution,
  ReadingActivity,
  Resolution,
  StatsByGenre,
  StatsByMonth,
  StatsOverview,
  StatsReadingPace,
  Status,
  TimeRange,
} from "./types";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path.startsWith("/api/ai/") || path.startsWith("/api/integrations") || path.startsWith("/api/koreader/settings") ? path : `${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail: unknown;
    try { detail = JSON.parse(text).detail; } catch {}
    throw new ApiError(typeof detail === "string" ? detail : `API ${res.status}: ${text}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// Books
export const getBooks = (params?: { status?: string; search?: string; limit?: number }, signal?: AbortSignal) => {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.search) qs.set("search", params.search);
  if (params?.limit) qs.set("limit", String(params.limit));
  const q = qs.toString();
  return request<{ books: Book[]; total: number }>(`/api/books${q ? `?${q}` : ""}`, { signal });
};

export const getGenres = () => request<string[]>("/api/books/genres");

export const getAuthors = () => request<string[]>("/api/books/authors");

export const getAuthorMatches = (author: string, signal?: AbortSignal) =>
  request<AuthorMatch[]>(`/api/books/author-matches?${new URLSearchParams({ author })}`, { signal });

export interface AuthorCredit {
  author: string | null;
  books: { id: number; title: string }[];
}

export interface AuthorCreditReview {
  author: string;
  book_ids: number[];
}

export const getAuthorCredit = (id: number) => request<AuthorCredit>(`/api/books/${id}/author-credit`);

export const forgetAuthorAlias = (author: string, preferred: string) =>
  request<AuthorMatch[]>(`/api/books/author-alias?${new URLSearchParams({ author, preferred })}`, { method: "DELETE" });

export const getBook = (id: number) => request<Book>(`/api/books/${id}`);

export const createBook = (data: Partial<Book> & { author_variant?: string }) =>
  request<Book>("/api/books", { method: "POST", body: JSON.stringify(data) });

export const updateBook = (id: number, data: Partial<Book> & { author_review?: AuthorCreditReview; author_variant?: string }) =>
  request<Book>(`/api/books/${id}`, { method: "PATCH", body: JSON.stringify(data) });

export const updateBookStatus = (id: number, status: Status, upNextPosition?: number) =>
  request<Book>(`/api/books/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status, up_next_position: upNextPosition }),
  });

export const deleteBook = (id: number) =>
  request<void>(`/api/books/${id}`, { method: "DELETE" });

export const reorderBooks = (bookIds: number[]) =>
  request<{ status: string }>("/api/books/reorder", {
    method: "PATCH",
    body: JSON.stringify({ book_ids: bookIds }),
  });

// Bulk
export interface BulkBookItem {
  title: string;
  author?: string;
  item_type?: ItemType;
  source_url?: string;
  lists?: string[];
  status?: Status;
  author_choice?: { incoming: string; preferred: string | null };
}
export interface BulkBookResult {
  title: string;
  action: "created" | "updated" | "failed" | "needs_author_review";
  book_id?: number;
  enriched: boolean;
  error?: string;
  incoming_author?: string | null;
  author_matches?: AuthorMatch[] | null;
}
export interface BulkAddResponse {
  results: BulkBookResult[];
  created: number;
  updated: number;
  failed: number;
  needs_author_review?: number;
}
export const bulkAddBooks = (books: BulkBookItem[], reviewAuthors = false) =>
  request<BulkAddResponse>("/api/books/bulk", {
    method: "POST",
    body: JSON.stringify({ books, review_authors: reviewAuthors }),
  });

// Search
export const searchOpenLibrary = (q: string, author?: string, signal?: AbortSignal) => {
  const qs = new URLSearchParams({ q });
  if (author) qs.set("author", author);
  return request<OpenLibraryResult[]>(`/api/search?${qs}`, { signal });
};

// Covers
export const searchCovers = (q: string, isbn?: string) => {
  const qs = new URLSearchParams({ q });
  if (isbn) qs.set("isbn", isbn);
  return request<{ url: string; source: string }[]>(`/api/covers/search?${qs}`);
};

// Lists
export const getLists = (signal?: AbortSignal) => request<ListItem[]>("/api/lists", { signal });
export const createList = (name: string) =>
  request<ListItem>("/api/lists", { method: "POST", body: JSON.stringify({ name }) });
export const renameList = (id: number, name: string) =>
  request<ListItem>(`/api/lists/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
export const deleteList = (id: number) =>
  request<void>(`/api/lists/${id}`, { method: "DELETE" });

// Calibre
export const searchCalibreBooks = (q: string, signal?: AbortSignal) =>
  request<{ id: number; title: string; author: string; formats?: string[] }[]>(
    `/api/calibre/books?q=${encodeURIComponent(q)}`, { signal }
  );

export const uploadEbook = async (bookId: number, file: File): Promise<Book> => {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`${BASE_URL}/api/books/${bookId}/upload`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new ApiError(typeof error.detail === "string" ? error.detail : `Upload failed (HTTP ${res.status}).`, res.status);
  }
  return res.json();
};

export const syncToCalibre = (bookId: number) =>
  request<{ status: string }>(`/api/books/${bookId}/calibre/sync`, { method: "POST" });

export const getStoredEbookUrl = (bookId: number, fmt = "EPUB") => `${BASE_URL}/api/books/${bookId}/ebook?fmt=${encodeURIComponent(fmt)}`;
export const deleteStoredEbook = (bookId: number, fmt = "EPUB") =>
  request<void>(`/api/books/${bookId}/ebook?fmt=${encodeURIComponent(fmt)}`, { method: "DELETE" });

export const getCalibreDownloadUrl = (calibreId: number, format: string) =>
  `${BASE_URL}/api/calibre/books/${calibreId}/download/${format}`;

export const deleteFormat = (calibreId: number, fmt: string) =>
  request<{ formats: string[] }>(`/api/calibre/books/${calibreId}/formats/${fmt}`, { method: "DELETE" });

// KOSync
export interface KoSyncDocument {
  document: string;
  book_id: number | null;
  book_title: string | null;
  book_status: Status | null;
  title: string | null;
  filename: string | null;
  progress: string | null;
  percentage: number | null;
  device: string | null;
  updated_at: string | null;
  meets_completion_threshold: boolean;
}

export const getUnlinkedDocuments = () =>
  request<KoSyncDocument[]>("/api/kosync/documents/unlinked");

export const getDocumentsForBook = (bookId: number) =>
  request<KoSyncDocument[]>(`/api/kosync/documents/for-book/${bookId}`);

export const unlinkDocument = (document: string, bookId: number) =>
  request<void>(`/api/kosync/documents/for-book/${bookId}/${encodeURIComponent(document)}`, {
    method: "DELETE",
  });

export const linkDocument = (document: string, bookId: number) =>
  request<{ status: string }>(`/api/kosync/documents/${encodeURIComponent(document)}/link`, {
    method: "POST",
    body: JSON.stringify({ book_id: bookId }),
  });

export const reindexHashes = (bookId?: number) =>
  request<{ status: string; hashes_indexed: number }>(`/api/kosync/reindex${bookId === undefined ? "" : `?book_id=${bookId}`}`, {
    method: "POST",
  });

export const getInbox = (dismissed = false) =>
  request<KoSyncDocument[]>(`/api/kosync/documents/inbox${dismissed ? "?dismissed=true" : ""}`);

export const setSyncDismissal = (document: string, dismissed: boolean) =>
  request<void>(`/api/kosync/documents/${encodeURIComponent(document)}/dismissal`, {
    method: "PUT", body: JSON.stringify({ dismissed }),
  });

export const addSyncItem = (document: string, title: string, status: "Reading" | "Finished") =>
  request<{ book_id: number }>(`/api/kosync/documents/${encodeURIComponent(document)}/add`, {
    method: "POST", body: JSON.stringify({ title, status }),
  });

export const getHighlights = (bookId: number) => request<Highlight[]>(`/api/books/${bookId}/highlights`);
export const saveHighlight = (bookId: number, data: HighlightInput, id?: number) =>
  request<Highlight>(`/api/books/${bookId}/highlights${id == null ? "" : `/${id}`}`, {
    method: id == null ? "POST" : "PUT", body: JSON.stringify(data),
  });
export const deleteHighlight = (bookId: number, id: number) =>
  request<void>(`/api/books/${bookId}/highlights/${id}`, { method: "DELETE" });

// Stats
export const getStatsOverview = (signal?: AbortSignal) => request<StatsOverview>("/api/stats/overview", { signal });
export const getStatsByMonth = () => request<StatsByMonth[]>("/api/stats/by-month");
export const getStatsByGenre = (signal?: AbortSignal) => request<StatsByGenre[]>("/api/stats/by-genre", { signal });
export const getStatsReadingPace = (signal?: AbortSignal) => request<StatsReadingPace>("/api/stats/reading-pace", { signal });
export const getRatingDistribution = (signal?: AbortSignal) =>
  request<RatingDistribution[]>("/api/stats/rating-distribution", { signal });
export const getStatsByYear = () =>
  request<{ year: number; count: number }[]>("/api/stats/by-year");

export const getReadingActivity = (resolution: Resolution, range: TimeRange, signal: AbortSignal) => {
  const params = new URLSearchParams({ resolution, range, include_book_ids: "true" });
  return request<ReadingActivity[]>(`/api/stats/reading-activity?${params}`, { signal });
};


export const getAiIntegrationStatus = () => request<{ enabled: boolean }>("/api/ai/status");
export const getAiLookupSettings = () => request<AiLookupSettings>("/api/ai/settings");
export const saveAiLookupSettings = (data: {
  enabled?: boolean;
  active_provider_id: number | null;
  lookup_provider_id?: number | null;
  similar_provider_id?: number | null;
  prompt?: string | null;
  similar_prompt?: string | null;
}) => request<AiLookupSettings>("/api/ai/settings", { method: "PUT", body: JSON.stringify(data) });
export const askAiIntegration = (query: string, localOnly = false) =>
  request<AiLookupCandidate[]>("/api/ai/lookup", {
    method: "POST", body: JSON.stringify({ query, local_only: localOnly }),
  });

export const findSimilarBooks = (bookId: number) =>
  request<AiLookupCandidate[]>("/api/ai/similar", {
    method: "POST", body: JSON.stringify({ book_id: bookId }),
  });

export const importRecommendation = (candidate: AiLookupCandidate & { author_variant?: string }) =>
  request<{ book: Book; already_added: boolean }>("/api/ai/import-recommendation", {
    method: "POST", body: JSON.stringify(candidate),
  });


export type ProviderDraft = Omit<AiProvider, "id" | "key_configured" | "verified" | "capabilities"> & {
  id?: number;
  api_key?: string;
  clear_key?: boolean;
  verify?: boolean;
};

export const saveAiProvider = (draft: ProviderDraft, enable: boolean) =>
  request<AiLookupSettings & { saved_provider_id: number }>("/api/ai/providers", {
    method: "POST", body: JSON.stringify({ ...draft, enable }),
  });

export const listAiModels = (draft: ProviderDraft) =>
  request<string[]>("/api/ai/provider-models", { method: "POST", body: JSON.stringify(draft) });

export const getAiCapabilities = (draft: ProviderDraft) =>
  request<AiCapabilities>("/api/ai/provider-capabilities", { method: "POST", body: JSON.stringify(draft) });

export const testAiProvider = (draft: ProviderDraft) =>
  request<{ status: string }>("/api/ai/test-provider", { method: "POST", body: JSON.stringify(draft) });

export const removeAiProvider = (id: number) =>
  request<AiLookupSettings>("/api/ai/remove-provider", { method: "POST", body: JSON.stringify({ id }) });

export type IntegrationId = "ebook-library";

export interface IntegrationSettings {
  enabled: boolean;
  configured: boolean;
  folder: string | null;
  deployment_folder: string | null;
  effective_folder: string | null;
}

export interface IntegrationFolderAccess {
  readable: boolean;
  writable: boolean;
}

export const getIntegrations = () =>
  request<Record<IntegrationId, IntegrationSettings>>("/api/integrations");

export interface LibraryLocation {
  directory: string | null;
  parent: string | null;
  directories: string[];
  database: string | null;
}

export const browseLibrary = (path?: string) =>
  request<LibraryLocation>(`/api/integrations/ebook-library/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`);

export const findLibraries = (path: string) =>
  request<{ matches: string[]; limited: boolean }>(`/api/integrations/ebook-library/find?path=${encodeURIComponent(path)}`);

export const checkIntegrationFolder = (id: IntegrationId, folder: string | null) =>
  request<IntegrationFolderAccess>(`/api/integrations/${id}/check`, { method: "POST", body: JSON.stringify({ folder }) });

export const saveIntegration = (id: IntegrationId, folder: string | null, enabled: boolean) =>
  request<IntegrationSettings>(`/api/integrations/${id}`, { method: "PUT", body: JSON.stringify({ folder, enabled }) });

export type EbookStorageBackend = "builtin" | "calibre";

export interface EbookStorageSettings {
  backend: EbookStorageBackend;
  calibre_available: boolean;
  has_stored_ebooks: boolean;
}

export interface CalibreImportPreview {
  books: {
    book_id: number;
    title: string;
    status: "ready" | "copied" | "missing";
    unsupported_formats: string[];
  }[];
  bytes_to_copy: number;
  bytes_available: number;
}

const ebookStoragePath = "/api/integrations/ebook-library";
export const getEbookStorage = (signal?: AbortSignal) => request<EbookStorageSettings>(`${ebookStoragePath}/storage`, { signal });
export const previewCalibreImport = () => request<CalibreImportPreview>(`${ebookStoragePath}/import-preview`);
export const importCalibreEbook = (bookId: number) =>
  request<{ status: "copied" }>(`${ebookStoragePath}/import/${bookId}`, { method: "POST" });
export const setEbookStorage = (backend: EbookStorageBackend, allow_unavailable = false) =>
  request<EbookStorageSettings>(`${ebookStoragePath}/storage`, {
    method: "PUT",
    body: JSON.stringify({ backend, allow_unavailable }),
  });

export interface KOReaderDevice {
  id: number;
  name: string;
  last_seen: number;
  auto_receive: boolean;
  ebook_delivery: boolean;
  highlight_uploads: boolean;
}

export interface KOReaderAutomation {
  auto_link: boolean;
  show_untracked: boolean;
  auto_start: boolean;
  auto_finish: boolean;
  activity_window_minutes: number;
  completion_review_percent: number;
}

export interface KOReaderPreferences {
  progress_sync: boolean;
  ebook_delivery: boolean;
  auto_send: boolean;
  highlight_uploads: boolean;
  automation: KOReaderAutomation;
}

export interface KOReaderSettings extends KOReaderPreferences {
  devices: KOReaderDevice[];
  plugin_version: string;
}

const koreaderSettingsPath = "/api/koreader/settings";

export const getKOReaderSettings = () => request<KOReaderSettings>(koreaderSettingsPath);
export const saveKOReaderSettings = (data: KOReaderPreferences & { auto_device_ids: number[]; delivery_device_ids: number[]; highlight_device_ids: number[] }) =>
  request<KOReaderSettings>(koreaderSettingsPath, { method: "PUT", body: JSON.stringify(data) });
export interface KOReaderPairingRequest {
  id: string;
  name: string;
  code: string;
}

export const getKOReaderPairingRequests = () =>
  request<KOReaderPairingRequest[]>("/api/koreader/settings/pairing-requests");

export const approveKOReaderPairing = (id: string) =>
  request<{ device_id: number }>(`/api/koreader/settings/pairing-requests/${id}`, { method: "POST" });

export const createKOReaderPairingCode = () =>
  request<{ code: string; expires_at: number }>(`${koreaderSettingsPath}/pairing`, { method: "POST" });
export const checkKOReaderPairing = (code: string) =>
  request<{ device_id: number | null }>(`${koreaderSettingsPath}/pairing/check`, {
    method: "POST", body: JSON.stringify({ code }),
  });
export const disconnectKOReader = (deviceId: number) =>
  request<void>(`${koreaderSettingsPath}/devices/${deviceId}`, { method: "DELETE" });
export const sendEbookToKOReader = (bookId: number, deviceId: number) =>
  request<{ status: "queued" }>(`${koreaderSettingsPath}/deliveries/${bookId}`, {
    method: "POST", body: JSON.stringify({ device_id: deviceId }),
  });

export interface SyncStatus {
  connected: boolean; enabled: boolean; checked: string | null;
  uploads: {book_id: number; fmt: string; filename: string; state: string; detail: string | null}[];
  imports: {remote_id: number; filenames: string | null; state: string; detail: string | null}[];
}
const calibreSettings = "/api/integrations/ebook-library";
export const fetchCalibreStatus = () => request<SyncStatus>(calibreSettings + "/status");
export const monitorCalibre = (enabled: boolean) => request<SyncStatus>(calibreSettings + "/monitor?enabled=" + enabled, {method:"PUT"});
export const importCalibre = (ids: number[] | null) => request<{queued: number}>(calibreSettings + "/import", {method:"POST", body:JSON.stringify(ids)});

export const linkCalibreImport = (remote: number, book: number) => request<SyncStatus>(calibreSettings + "/review?remote_id=" + remote + "&book_id=" + book, {method:"POST"});

export type CalibreRetry = {kind: "all"} | {kind: "upload"; book_id: number; fmt: string} | {kind: "import"; remote_id: number};
export const retryCalibreIssues = (target: CalibreRetry) =>
  request<{queued: number; status: SyncStatus}>(calibreSettings + "/retry", {method: "POST", body: JSON.stringify(target)});

export function calibreFailures(status: SyncStatus) {
  return [
    ...status.uploads.filter(row => row.state === "failed" || (row.state === "pending" && row.detail))
      .map(row => ({ key: `upload:${row.book_id}:${row.fmt}`, title: row.filename, detail: row.detail,
        target: { kind: "upload", book_id: row.book_id, fmt: row.fmt } satisfies CalibreRetry })),
    ...status.imports.filter(row => ["auto", "manual", "legacy"].includes(row.state) && row.detail)
      .map(row => ({ key: `import:${row.remote_id}`, title: `Calibre book #${row.remote_id}`, detail: row.detail,
        target: { kind: "import", remote_id: row.remote_id } satisfies CalibreRetry })),
  ];
}

export const getCalibreImportCandidates = () =>
  request<{ id: number; title: string; author: string | null }[]>(calibreSettings + "/import-candidates");
