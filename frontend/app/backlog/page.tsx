"use client";

import { applyBookChange, publishBookChange, useBookChanges } from "@/lib/bookChanges";
import AddBookModal from "@/components/AddBookModal";
import BookCover from "@/components/BookCover";
import BookProgress from "@/components/BookProgress";
import BookModal from "@/components/BookModal";
import RequestError from "@/components/RequestError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { getBooks, getLists, updateBookStatus } from "@/lib/api";
import { Book, Format, ListItem } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Check, Filter, ListPlus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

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

type QueueState = "saving" | "error";

function BookRow({ book, queueState, onClick, onQueue }: {
  book: Book;
  queueState?: QueueState;
  onClick: (trigger: HTMLButtonElement) => void;
  onQueue: () => void;
}) {
  const queueErrorId = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-1 px-3 md:gap-x-2 md:px-4" data-backlog-book={book.id}>
      <div className="relative flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-3 hover:bg-muted">
        <div aria-hidden="true" className="shrink-0">
          <BookCover url={book.cover_url} calibreCoverUrl={book.calibre_cover_url} title={book.title} author={book.author} size="sm" />
        </div>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={(event) => onClick(event.currentTarget)}
            className="block max-w-full rounded-sm text-left outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:ring-2 focus-visible:before:ring-ring">
            <span className="line-clamp-2 [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] text-lg font-semibold leading-tight">{book.title}</span>
          </button>
          {book.author && <p className="mt-1 break-words text-[13px] leading-snug text-muted-foreground">{book.author}</p>}
          {(book.genres.length > 0 || book.lists.length > 0) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {book.genres.map((g) => <Badge key={g} variant="secondary" className="max-w-full px-1.5 py-0 [overflow-wrap:anywhere]">{g}</Badge>)}
              {book.lists.map((l) => <Badge key={l} variant="outline" className="max-w-full px-1.5 py-0 [overflow-wrap:anywhere]">{l}</Badge>)}
            </div>
          )}
          <p className="mt-1 empty:hidden text-xs tabular-nums text-muted-foreground">
            {[book.year_published, book.pages ? `${book.pages.toLocaleString()} pp` : null, book.format].filter(Boolean).join(" · ")}
          </p>
          <BookProgress book={book} />
        </div>
      </div>
      <Button type="button" variant="ghost" size="sm" className="h-11 shrink-0 gap-1.5 px-2 aria-disabled:opacity-60"
        data-queue-book
        aria-label={queueState === "error" ? `Retry queueing ${book.title}` : queueState === "saving"
          ? `Queueing ${book.title} in Up Next` : `Queue ${book.title} in Up Next`}
        aria-describedby={queueState === "error" ? queueErrorId : undefined}
        aria-disabled={queueState === "saving"}
        onClick={onQueue}
      >
        <ListPlus aria-hidden="true" />
        {queueState === "saving" ? "Queueing…" : queueState === "error" ? "Retry" : "Queue"}
      </Button>
      {queueState === "error" && <p id={queueErrorId} role="alert" className="basis-full px-2 pb-3 text-sm text-destructive">Could not add this book to Up Next.</p>}
    </div>
  );
}

function GroupSection({ label, books, onClick, onQueue, queueStates }: {
  label: string;
  books: Book[];
  onClick: (book: Book, trigger: HTMLButtonElement) => void;
  onQueue: (book: Book) => void;
  queueStates: Partial<Record<number, QueueState>>;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label={label || "Backlog books"} className="border-t border-border">
      {label && (
        <button
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-baseline gap-2 border-b px-4 py-3 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="min-w-0 [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] text-xl font-semibold">{label}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{books.length}</span>
        </button>
      )}
      {open && (
        <div className="divide-y divide-border">
          {books.map((book) => (
            <BookRow key={book.id} book={book} queueState={queueStates[book.id]}
              onClick={(trigger) => onClick(book, trigger)} onQueue={() => onQueue(book)} />
          ))}
        </div>
      )}
    </section>
  );
}

const desktopQuery = "(min-width: 768px)";
const isMobile = () => !window.matchMedia(desktopQuery).matches;
const isServerMobile = () => false;

function subscribeToLayout(onChange: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export default function BacklogPage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [lists, setLists] = useState<ListItem[]>([]);
  const [loadStatus, setLoadStatus] = useState<"loading" | "success" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [queueStates, setQueueStates] = useState<Partial<Record<number, QueueState>>>({});
  const [announcement, setAnnouncement] = useState("");
  const pendingQueue = useRef(new Set<number>());
  const bookTrigger = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const filterPanelId = useId();
  const mobile = useSyncExternalStore(subscribeToLayout, isMobile, isServerMobile);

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

  const query = search.trim().toLowerCase();

  const filteredBooks = useMemo(() => {
    let result = books;
    if (query) result = result.filter((book) => book.title.toLowerCase().includes(query) || book.author?.toLowerCase().includes(query));
    if (filterGenres.length > 0) result = result.filter((b) => filterGenres.every((g) => b.genres.includes(g)));
    if (filterLists.length > 0) result = result.filter((b) => filterLists.every((l) => b.lists.includes(l)));
    if (filterFormat) result = result.filter((b) => b.format === filterFormat);
    if (filterYearFrom) result = result.filter((b) => b.year_published !== null && b.year_published >= +filterYearFrom);
    if (filterYearTo) result = result.filter((b) => b.year_published !== null && b.year_published <= +filterYearTo);
    if (filterPagesFrom) result = result.filter((b) => b.pages !== null && b.pages >= +filterPagesFrom);
    if (filterPagesTo) result = result.filter((b) => b.pages !== null && b.pages <= +filterPagesTo);
    return sortBooks(result, sortBy);
  }, [books, query, filterGenres, filterLists, filterFormat, filterYearFrom, filterYearTo, filterPagesFrom, filterPagesTo, sortBy]);

  const hasConstraints = Boolean(query || activeFilterCount);
  const groups = useMemo(() => groupBooks(filteredBooks, groupBy), [filteredBooks, groupBy]);

  const clearFilters = () => {
    setFilterGenres([]); setFilterLists([]);
    setFilterFormat(""); setFilterYearFrom(""); setFilterYearTo("");
    setFilterPagesFrom(""); setFilterPagesTo("");
  };

  const toggleChip = <T extends string>(val: T, arr: T[], setter: (v: T[]) => void) =>
    setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);

  async function queueBook(book: Book) {
    if (pendingQueue.current.has(book.id)) return;
    pendingQueue.current.add(book.id);
    setQueueStates((current) => ({ ...current, [book.id]: "saving" }));
    setAnnouncement("");
    try {
      const updated = await updateBookStatus(book.id, "Up Next");
      const focusedRow = document.activeElement?.closest("[data-backlog-book]");
      if (focusedRow?.getAttribute("data-backlog-book") === String(book.id)) {
        const rows = Array.from(results.current?.querySelectorAll("[data-backlog-book]") ?? []);
        const index = rows.indexOf(focusedRow);
        const adjacent = [...rows.slice(index + 1), ...rows.slice(0, index).reverse()]
          .filter((row) => row.getAttribute("data-backlog-book") !== String(book.id));
        requestAnimationFrame(() => {
          if (document.activeElement !== document.body) return;
          const next = adjacent.find((row) => row.isConnected)?.querySelector<HTMLButtonElement>("[data-queue-book]");
          (next ?? addButton.current ?? searchInput.current)?.focus({ preventScroll: true });
        });
      }
      publishBookChange({ book: updated });
      setAnnouncement(`${updated.title} added to Up Next.`);
      setQueueStates((current) => {
        const next = { ...current };
        delete next[book.id];
        return next;
      });
    } catch {
      setQueueStates((current) => ({ ...current, [book.id]: "error" }));
    } finally {
      pendingQueue.current.delete(book.id);
    }
  }

  function clearResults() {
    setSearch("");
    clearFilters();
    searchInput.current?.focus();
  }

  const matchingLabel = `${filteredBooks.length} of ${books.length} books`;
  const sortControls = (
    <>
      <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortBy)}>
        <SelectTrigger aria-label="Sort backlog" className="h-9 w-full min-w-0 md:w-auto md:min-w-[130px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(SORT_LABELS) as SortBy[]).map((k) => (
            <SelectItem key={k} value={k}>{SORT_LABELS[k]}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
        <SelectTrigger aria-label="Group backlog" className="h-9 w-full min-w-0 md:w-auto md:min-w-[130px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(GROUP_LABELS) as GroupBy[]).map((k) => (
            <SelectItem key={k} value={k}>{GROUP_LABELS[k]}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );

  const filterFields = (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
      <div>
        <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-2">Genre</p>
        <div className="flex flex-wrap gap-1.5">
          {ALL_GENRES.map((g) => (
            <Button key={g} type="button" size="sm"
              aria-pressed={filterGenres.includes(g)}
              variant={filterGenres.includes(g) ? "default" : "outline"}
              onClick={() => toggleChip(g, filterGenres, setFilterGenres)}
              className="min-h-11 rounded-full text-xs md:min-h-8">
              {filterGenres.includes(g) && <Check aria-hidden="true" />}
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
                aria-pressed={filterLists.includes(l)}
                variant={filterLists.includes(l) ? "secondary" : "outline"}
                onClick={() => toggleChip(l, filterLists, setFilterLists)}
                className="min-h-11 rounded-full text-xs md:min-h-8">
                {filterLists.includes(l) && <Check aria-hidden="true" />}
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
            <Input type="number" className="min-w-0 flex-1" placeholder="From" aria-label="From year" value={filterYearFrom} onChange={(e) => setFilterYearFrom(e.target.value)} />
            <Input type="number" className="min-w-0 flex-1" placeholder="To" aria-label="To year" value={filterYearTo} onChange={(e) => setFilterYearTo(e.target.value)} />
          </div>
        </div>
        <div>
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-1">Pages</p>
          <div className="flex gap-2">
            <Input type="number" className="min-w-0 flex-1" placeholder="Min" aria-label="Minimum pages" value={filterPagesFrom} onChange={(e) => setFilterPagesFrom(e.target.value)} />
            <Input type="number" className="min-w-0 flex-1" placeholder="Max" aria-label="Maximum pages" value={filterPagesTo} onChange={(e) => setFilterPagesTo(e.target.value)} />
          </div>
        </div>
        <div>
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))] mb-1">Format</p>
          <Select value={filterFormat || "none"} onValueChange={(v) => setFilterFormat(v === "none" ? "" : v as Format)}>
            <SelectTrigger aria-label="Format">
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
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0 space-y-2 border-b bg-background px-4 py-3 md:px-6 md:py-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="mr-auto font-[family-name:var(--font-serif)] text-2xl font-bold">Backlog</h1>
          {loadStatus === "success" && <span role="status" className="text-sm tabular-nums text-muted-foreground">{matchingLabel}</span>}
          <Button
            ref={filterButton}
            type="button"
            size="sm"
            variant={showFilters ? "default" : "outline"}
            aria-label="Filters"
            aria-expanded={showFilters}
            aria-controls={filterPanelId}
            aria-haspopup={mobile ? "dialog" : undefined}
            onClick={() => setShowFilters((open) => !open)}
            className="min-h-11 gap-1.5 md:min-h-0"
          >
            <Filter aria-hidden="true" />
            <span>Filters</span>
            {activeFilterCount > 0 && <Badge variant="secondary">{activeFilterCount}</Badge>}
          </Button>
          {activeFilterCount > 0 && (
            <Button type="button" variant="ghost" size="icon" aria-label="Clear filters"
              onClick={() => { clearFilters(); filterButton.current?.focus(); }}
              className="size-11 md:size-8">
              <X aria-hidden="true" />
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Input ref={searchInput} className="min-w-0 flex-1 md:h-9" type="search" aria-label="Search backlog"
            placeholder="Search backlog" value={search} onChange={(event) => setSearch(event.target.value)} />
          {!mobile && sortControls}
        </div>
      </div>

      {mobile ? (
        <Sheet open={showFilters} onOpenChange={setShowFilters}>
          <SheetContent id={filterPanelId} side="bottom" aria-describedby={undefined}
            onCloseAutoFocus={(event) => { event.preventDefault(); filterButton.current?.focus({ preventScroll: true }); }}
            className="max-h-[85dvh] rounded-t-xl">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3">
              <SheetTitle>Filter backlog</SheetTitle>
              <span role="status" className="text-sm tabular-nums text-muted-foreground">{matchingLabel}</span>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
              <div className="grid grid-cols-2 gap-2">{sortControls}</div>
              {filterFields}
            </div>
            <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <Button type="button" variant="ghost" aria-disabled={!activeFilterCount}
                onClick={clearFilters} className="min-h-11 aria-disabled:opacity-50">Clear filters</Button>
              <Button type="button" onClick={() => setShowFilters(false)} className="min-h-11">Show results</Button>
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        <div id={filterPanelId} hidden={!showFilters} className="max-h-[42dvh] shrink-0 overflow-y-auto border-b px-6 py-4">
          {showFilters && filterFields}
        </div>
      )}
      <p role="status" className="sr-only">{announcement}</p>

      {/* Book list */}
      <div ref={results} className="flex-1 overflow-auto p-4 md:p-6 space-y-6" aria-busy={loadStatus === "loading"}>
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
          <div className="space-y-3 py-12 text-center">
            <p className="font-[family-name:var(--font-serif)] text-xl font-semibold">
              {books.length > 0 || hasConstraints ? "No matching books" : "Your backlog is empty"}
            </p>
            {hasConstraints ? (
              <Button variant="outline" size="sm" onClick={clearResults}>{activeFilterCount ? "Clear filters" : "Clear search"}</Button>
            ) : (
              <Button ref={addButton} onClick={() => setAddOpen(true)}>Add a book</Button>
            )}
          </div>
        ) : (
          groups.map(({ label, books: groupedBooks }) => (
            <GroupSection key={label || "_all"} label={label} books={groupedBooks}
              onClick={(book, trigger) => { bookTrigger.current = trigger; setSelectedBook(book); }}
              onQueue={queueBook} queueStates={queueStates} />
          ))
        )}
      </div>

      {addOpen && (
        <AddBookModal
          onClose={() => setAddOpen(false)}
          restoreFocus={() => (addButton.current ?? searchInput.current)?.focus({ preventScroll: true })}
          onAdded={(book) => {
            publishBookChange({ book });
            setAnnouncement(`${book.title} added to ${book.status === "TBR" ? "Backlog" : book.status}.`);
            if (book.lists.length > 0) void getLists().then(setLists).catch(() => {});
          }}
        />
      )}

      {selectedBook && (
        <BookModal
          book={selectedBook}
          onClose={() => setSelectedBook(null)}
          restoreFocus={() => {
            const trigger = bookTrigger.current;
            (trigger?.isConnected ? trigger : addButton.current ?? searchInput.current)?.focus({ preventScroll: true });
          }}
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
