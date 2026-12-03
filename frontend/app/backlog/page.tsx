"use client";

import { applyBookChange, useBookChanges } from "@/lib/bookChanges";
import BookCover from "@/components/BookCover";
import BookProgress from "@/components/BookProgress";
import BookModal from "@/components/BookModal";
import RequestError from "@/components/RequestError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getBooks, getLists } from "@/lib/api";
import { Book, Format, ListItem } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Filter, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type GroupBy = "none" | "genre" | "list" | "year" | "author" | "format" | "rating";
type SortBy = "title" | "author" | "year_asc" | "year_desc" | "pages_asc" | "pages_desc";

const ALL_GENRES = [
  "Fiction", "Non-Fiction", "Fantasy", "Science Fiction", "Literary Fiction",
  "Mystery", "Thriller", "Romance", "Horror", "Historical Fiction",
  "Biography", "Philosophy", "Religion", "Self-Help", "Poetry",
];

const SORT_LABELS: Record<SortBy, string> = {
  title: "Title (A–Z)",
  author: "Author",
  year_asc: "Year (oldest)",
  year_desc: "Year (newest)",
  pages_asc: "Pages (shortest)",
  pages_desc: "Pages (longest)",
};

const GROUP_LABELS: Record<GroupBy, string> = {
  none: "No grouping",
  genre: "Genre",
  list: "List",
  year: "Year Published",
  author: "Author",
  format: "Format",
  rating: "Rating",
};

function sortBooks(books: Book[], sort: SortBy): Book[] {
  return [...books].sort((a, b) => {
    switch (sort) {
      case "title": return a.title.localeCompare(b.title);
      case "author": return (a.author ?? "").localeCompare(b.author ?? "");
      case "year_asc": return (a.year_published ?? 9999) - (b.year_published ?? 9999);
      case "year_desc": return (b.year_published ?? 0) - (a.year_published ?? 0);
      case "pages_asc": return (a.pages ?? 9999) - (b.pages ?? 9999);
      case "pages_desc": return (b.pages ?? 0) - (a.pages ?? 0);
    }
  });
}

function groupBooks(books: Book[], groupBy: GroupBy): Array<{ label: string; books: Book[] }> {
  if (groupBy === "none") return [{ label: "", books }];
  const groups = new Map<string, Book[]>();
  const addTo = (key: string, book: Book) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(book);
  };
  for (const book of books) {
    switch (groupBy) {
      case "genre":
        if (book.genres.length === 0) addTo("Unclassified", book);
        else book.genres.forEach((g) => addTo(g, book));
        break;
      case "list":
        if (book.lists.length === 0) addTo("Not in a list", book);
        else book.lists.forEach((l) => addTo(l, book));
        break;
      case "year":
        addTo(book.year_published ? String(book.year_published) : "Unknown year", book);
        break;
      case "author":
        addTo(book.author ?? "Unknown author", book);
        break;
      case "format":
        addTo(book.format ?? "Unknown format", book);
        break;
      case "rating":
        addTo(book.rating ? "★".repeat(book.rating) : "Unrated", book);
        break;
    }
  }
  return Array.from(groups.entries())
    .map(([label, books]) => ({ label, books }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function BookRow({ book, onClick }: { book: Book; onClick: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } }}
      className="flex items-center gap-4 px-4 py-3 hover:bg-[hsl(var(--muted))] active:scale-[0.99] cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <BookCover url={book.cover_url} calibreCoverUrl={book.calibre_cover_url} title={book.title} author={book.author} size="sm" />
      <div className="flex-1 min-w-0">
        <p className="line-clamp-2 break-words font-[family-name:var(--font-serif)] text-lg font-semibold leading-tight">{book.title}</p>
        {book.author && <p className="mt-1 line-clamp-2 break-words text-[13px] leading-snug text-muted-foreground">{book.author}</p>}
        <div className="flex flex-wrap gap-1 mt-1">
          {book.genres.map((g) => (
            <Badge key={g} variant="secondary" className="text-[10px] px-1.5 py-0">{g}</Badge>
          ))}
          {book.lists.map((l) => (
            <Badge key={l} variant="outline" className="text-[10px] px-1.5 py-0">{l}</Badge>
          ))}
        </div>
        <BookProgress book={book} />
      </div>
      <div className="flex-shrink-0 text-right tabular-nums space-y-0.5">
        {book.year_published && <p className="text-xs text-muted-foreground">{book.year_published}</p>}
        {book.pages && <p className="text-xs text-muted-foreground">{book.pages.toLocaleString()} pp</p>}
        {book.format && <p className="text-xs text-muted-foreground">{book.format}</p>}
      </div>
    </div>
  );
}

function GroupSection({ label, books, onClick }: { label: string; books: Book[]; onClick: (b: Book) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label={label || "Backlog books"} className="border-t border-border">
      {label && (
        <button
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="w-full flex items-center gap-2 px-4 py-3 border-b hover:bg-accent transition-colors text-left"
        >
          <span className="font-[family-name:var(--font-serif)] text-xl font-semibold">{label}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{books.length}</span>
        </button>
      )}
      {open && (
        <div className="divide-y divide-border">
          {books.map((b) => <BookRow key={b.id} book={b} onClick={() => onClick(b)} />)}
        </div>
      )}
    </section>
  );
}

export default function BacklogPage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [lists, setLists] = useState<ListItem[]>([]);
  const [loadStatus, setLoadStatus] = useState<"loading" | "success" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);

  const [search, setSearch] = useState("");
  const [filterGenres, setFilterGenres] = useState<string[]>([]);
  const [filterLists, setFilterLists] = useState<string[]>([]);
  const [filterFormat, setFilterFormat] = useState<Format | "">("");
  const [filterYearFrom, setFilterYearFrom] = useState("");
  const [filterYearTo, setFilterYearTo] = useState("");
  const [filterPagesFrom, setFilterPagesFrom] = useState("");
  const [filterPagesTo, setFilterPagesTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);

  const [groupBy, setGroupBy] = useState<GroupBy>("list");
  const [sortBy, setSortBy] = useState<SortBy>("title");

  useBookChanges((change) => setBooks((current) => applyBookChange(current, change, "TBR")));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([getBooks({ status: "TBR" }, signal), getLists(signal)])
      .then(([bookResults, listResults]) => {
        if (signal.aborted) return;
        setBooks(bookResults.books);
        setLists(listResults);
        setLoadStatus("success");
      })
      .catch(() => {
        if (!signal.aborted) setLoadStatus("error");
      });
    return () => controller.abort();
  }, [loadAttempt]);

  const retryLoad = () => {
    setLoadStatus("loading");
    setLoadAttempt((attempt) => attempt + 1);
  };

  const listNames = lists.map((l) => l.name);

  const activeFilterCount = [
    filterGenres.length > 0, filterLists.length > 0, filterFormat !== "",
    filterYearFrom !== "" || filterYearTo !== "",
    filterPagesFrom !== "" || filterPagesTo !== "",
  ].filter(Boolean).length;

  const filteredBooks = useMemo(() => {
    let result = books;
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((b) => b.title.toLowerCase().includes(q) || b.author?.toLowerCase().includes(q));
    }
    if (filterGenres.length > 0) result = result.filter((b) => filterGenres.every((g) => b.genres.includes(g)));
    if (filterLists.length > 0) result = result.filter((b) => filterLists.every((l) => b.lists.includes(l)));
    if (filterFormat) result = result.filter((b) => b.format === filterFormat);
    if (filterYearFrom) result = result.filter((b) => b.year_published !== null && b.year_published >= +filterYearFrom);
    if (filterYearTo) result = result.filter((b) => b.year_published !== null && b.year_published <= +filterYearTo);
    if (filterPagesFrom) result = result.filter((b) => b.pages !== null && b.pages >= +filterPagesFrom);
    if (filterPagesTo) result = result.filter((b) => b.pages !== null && b.pages <= +filterPagesTo);
    return sortBooks(result, sortBy);
  }, [books, search, filterGenres, filterLists, filterFormat, filterYearFrom, filterYearTo, filterPagesFrom, filterPagesTo, sortBy]);

  const groups = useMemo(() => groupBooks(filteredBooks, groupBy), [filteredBooks, groupBy]);

  const clearFilters = () => {
    setSearch(""); setFilterGenres([]); setFilterLists([]);
    setFilterFormat(""); setFilterYearFrom(""); setFilterYearTo("");
    setFilterPagesFrom(""); setFilterPagesTo("");
  };

  const toggleChip = <T extends string>(val: T, arr: T[], setter: (v: T[]) => void) =>
    setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 space-y-2 bg-[hsl(var(--background))]">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Backlog</h1>
          {loadStatus === "success" && (
            <span className="text-sm text-[hsl(var(--muted-foreground))]">{filteredBooks.length} of {books.length}</span>
          )}
          <div className="flex-1" />
          <Button
            size="sm"
            variant={showFilters ? "default" : "outline"}
            onClick={() => setShowFilters((v) => !v)}
            className="gap-1.5"
          >
            <Filter size={15} />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 && (
              <Badge variant="secondary" className="ml-0.5">{activeFilterCount}</Badge>
            )}
          </Button>
          {activeFilterCount > 0 && (
            <Button variant="ghost" size="icon" onClick={clearFilters} className="h-8 w-8">
              <X size={14} />
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Input
            className="col-span-2 h-9 min-w-0 flex-1"
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortBy)}>
            <SelectTrigger className="h-9 w-full min-w-0 sm:w-auto sm:min-w-[130px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORT_LABELS) as SortBy[]).map((k) => (
                <SelectItem key={k} value={k}>{SORT_LABELS[k]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
            <SelectTrigger className="h-9 w-full min-w-0 sm:w-auto sm:min-w-[130px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(GROUP_LABELS) as GroupBy[]).map((k) => (
                <SelectItem key={k} value={k}>{GROUP_LABELS[k]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Filter panel */}
      {showFilters && (
        <div className="bg-[hsl(var(--background))] border-b px-6 py-4 flex-shrink-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div>
              <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-2">Genre</p>
              <div className="flex flex-wrap gap-1.5">
                {ALL_GENRES.map((g) => (
                  <Button key={g} type="button" size="sm"
                    variant={filterGenres.includes(g) ? "default" : "outline"}
                    onClick={() => toggleChip(g, filterGenres, setFilterGenres)}
                    className="rounded-full h-7 text-xs">
                    {g}
                  </Button>
                ))}
              </div>
            </div>

            {listNames.length > 0 && (
              <div>
                <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-2">List</p>
                <div className="flex flex-wrap gap-1.5">
                  {listNames.map((l) => (
                    <Button key={l} type="button" size="sm"
                      variant={filterLists.includes(l) ? "secondary" : "outline"}
                      onClick={() => toggleChip(l, filterLists, setFilterLists)}
                      className="rounded-full h-7 text-xs">
                      {l}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-1">Year Published</p>
                <div className="flex gap-2">
                  <Input type="number" className="flex-1 h-8" placeholder="From" value={filterYearFrom} onChange={(e) => setFilterYearFrom(e.target.value)} />
                  <Input type="number" className="flex-1 h-8" placeholder="To" value={filterYearTo} onChange={(e) => setFilterYearTo(e.target.value)} />
                </div>
              </div>
              <div>
                <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-1">Pages</p>
                <div className="flex gap-2">
                  <Input type="number" className="flex-1 h-8" placeholder="Min" value={filterPagesFrom} onChange={(e) => setFilterPagesFrom(e.target.value)} />
                  <Input type="number" className="flex-1 h-8" placeholder="Max" value={filterPagesTo} onChange={(e) => setFilterPagesTo(e.target.value)} />
                </div>
              </div>
              <div>
                <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-1">Format</p>
                <Select value={filterFormat || "none"} onValueChange={(v) => setFilterFormat(v === "none" ? "" : v as Format)}>
                  <SelectTrigger className="h-8">
                    <SelectValue placeholder="All formats" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">All formats</SelectItem>
                    <SelectItem value="Physical">Physical</SelectItem>
                    <SelectItem value="eBook">eBook</SelectItem>
                    <SelectItem value="Audiobook">Audiobook</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Book list */}
      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6" aria-busy={loadStatus === "loading"}>
        {loadStatus === "loading" ? (
          <div className="space-y-2" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3 rounded-lg border">
                <Skeleton className="h-12 w-8 rounded" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-full max-w-48" />
                  <Skeleton className="h-3 w-full max-w-32" />
                </div>
                <Skeleton className="h-3 w-16" />
              </div>
            ))}
          </div>
        ) : loadStatus === "error" ? (
          <RequestError message="Could not load the backlog." onRetry={retryLoad} />
        ) : filteredBooks.length === 0 ? (
          <div className="text-center py-12 text-[hsl(var(--muted-foreground))]">
            <p className="text-lg font-medium">{books.length === 0 ? "Your backlog is empty" : "No books match your filters"}</p>
            {books.length > 0 && (search || activeFilterCount > 0) && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="mt-3">Clear filters</Button>
            )}
          </div>
        ) : (
          groups.map(({ label, books: groupedBooks }) => (
            <GroupSection key={label || "_all"} label={label} books={groupedBooks} onClick={setSelectedBook} />
          ))
        )}
      </div>

      {selectedBook && (
        <BookModal
          book={selectedBook}
          onClose={() => setSelectedBook(null)}
          onUpdated={(updated, relatedBookIds) => {
            setBooks((bs) => applyBookChange(bs, { book: updated, relatedBookIds }, "TBR"));
            setSelectedBook((current) => current?.id === updated.id ? updated : current);
          }}
          onImported={(imported) => {
            if (imported.status !== "TBR") return;
            setBooks((current) => current.some((book) => book.id === imported.id) ? current : [...current, imported]);
          }}
          onDeleted={(id) => {
            setBooks((bs) => bs.filter((b) => b.id !== id));
            setSelectedBook(null);
          }}
        />
      )}
    </div>
  );
}
