export type Status = "TBR" | "Up Next" | "Reading" | "Paused" | "Finished" | "DNF";
export const ITEM_TYPES = ["Book", "Essay", "Comic", "Poem"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type Format = "Physical" | "eBook" | "Audiobook";

export interface Book {
  id: number;
  title: string;
  author: string | null;
  item_type: ItemType | null;
  source_url: string | null;
  isbn: string | null;
  year_published: number | null;
  pages: number | null;
  status: Status;
  rating: number | null;
  format: Format | null;
  date_started: string | null;
  date_finished: string | null;
  notes: string | null;
  edition: string | null;
  goodreads_url: string | null;
  cover_url: string | null;
  current_page: number | null;
  progress: number | null;
  calibre_id: number | null;
  ebook_storage?: "builtin" | "calibre";
  stored_ebook?: { id: string; filename: string; size_bytes: number } | null;
  ebook_library_available?: boolean;
  calibre_formats: string[];
  calibre_cover_url: string | null;
  sort_order: number;
  genres: string[];
  lists: string[];
  created_at: string;
  updated_at: string;
}

export interface OpenLibraryResult {
  title: string;
  author: string | null;
  isbn: string | null;
  year: number | null;
  pages: number | null;
  genres: string[];
  cover_url: string | null;
  ol_key: string | null;
}

export interface ListItem {
  id: number;
  name: string;
  book_count: number;
}

export interface StatsOverview {
  total: number;
  by_status: Record<string, number>;
  total_pages: number;
  total_finished: number;
  avg_rating: number | null;
}

export interface StatsByMonth {
  month: string;
  books: number;
  pages: number;
}

export interface StatsByGenre {
  genre: string;
  count: number;
}

export interface StatsReadingPace {
  avg_days_to_finish: number | null;
  fastest_book: string | null;
  fastest_days: number | null;
  slowest_book: string | null;
  slowest_days: number | null;
  books_with_dates: number;
}

export interface RatingDistribution {
  rating: number;
  count: number;
}

export interface ReadingActivity {
  period: string;
  pages: number;
  books: number;
}

export type Resolution = "day" | "week" | "month";
export type TimeRange = "current_year" | "previous_year" | "trailing_1y" | "all";

export const STATUS_ORDER: Status[] = ["TBR", "Up Next", "Reading", "Paused", "Finished", "DNF"];
export const BOARD_STATUSES: Status[] = ["Paused", "Up Next", "Reading", "Finished"];

export const STATUS_COLORS: Record<Status, string> = {
  "TBR": "bg-slate-100 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700",
  "Up Next": "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-700",
  "Reading": "bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-700",
  "Paused": "bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-700",
  "Finished": "bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300 border-green-200 dark:border-green-700",
  "DNF": "bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-700",
};

export const STATUS_COLUMN_COLORS: Record<Status, string> = {
  "TBR": "bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700",
  "Up Next": "bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800",
  "Reading": "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800",
  "Paused": "bg-violet-50 dark:bg-violet-950/40 border-violet-200 dark:border-violet-800",
  "Finished": "bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800",
  "DNF": "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800",
};


export interface HighlightInput {
  quote: string;
  note: string | null;
  location: string | null;
  source_url: string | null;
}

export interface Highlight extends HighlightInput {
  id: number;
  source: "manual" | "koreader";
  created_at: string;
}

export type AiSearchMode = "off" | "provider";

export interface AiCapabilities {
  thinking_levels: string[];
  provider_search: boolean;
  max_output_tokens: number | null;
}

export interface AiProvider {
  id: number;
  name: string;
  base_url: string;
  protocol: "native" | "compatible" | "responses" | "claude" | "gemini";
  model: string;
  key_configured: boolean;
  verified: boolean;
  thinking_level: string | null;
  search_mode: AiSearchMode;
  max_output_tokens: number | null;
  capabilities: AiCapabilities;
}

export interface AiLookupSettings {
  enabled: boolean;
  active_provider_id: number | null;
  lookup_provider_id: number | null;
  similar_provider_id: number | null;
  providers: AiProvider[];
  default_ollama_url: string;
  prompt: string;
  default_prompt: string;
  similar_prompt: string;
  default_similar_prompt: string;
}

export interface AuthorMatch {
  name: string;
  remembered: boolean;
}

export interface AiLookupCandidate {
  title: string;
  author: string | null;
  item_type: ItemType | null;
  year: number | null;
  isbn: string | null;
  pages: number | null;
  edition: string | null;
  cover_url: string | null;
  source_url: string | null;
  genres: string[];
  sources: { title: string; url: string }[];
  reason?: string | null;
  author_matches?: AuthorMatch[];
}
