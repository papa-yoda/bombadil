"use client";

import { ApiError, createBook, askAiIntegration, getAiIntegrationStatus, getEbookStorage, getBooks, importCalibre, uploadEbook } from "@/lib/api";
import { AiLookupCandidate, Book, ITEM_TYPES, ItemType, OpenLibraryResult, Status, STATUS_ORDER } from "@/lib/types";
import { ChevronDown, FileCheck, ImageIcon, Sparkles, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import BookCover from "./BookCover";
import BombadilLoading from "./BombadilLoading";
import BookLabelPicker, { keepLabelPickerOpen } from "./BookLabelPicker";
import CoverSearchPanel from "./CoverSearchPanel";
import { AuthorReviewDialog } from "./AuthorMatchReview";
import { useAuthorReview } from "@/lib/useAuthorReview";

import {
  BOOK_SEARCH_DELAY, calibreFormats, canGroup, groupSearchResults, importableFormats, librarySearchRows, searchAllBookSources,
  type BookSearchResult,
} from "@/lib/bookSearch";

interface Props {
  initialQuery?: string;
  initialMode?: "search" | "catalog" | "ai" | "manual";
  initialMatch?: { row: BookSearchResult; rows: BookSearchResult[] };
  onOpenBook: (book: Book) => void;
  onClose: () => void;
  onAdded: (book: Book) => void;
  restoreFocus?: () => void;
}

export default function AddBookModal({ onClose, onAdded, restoreFocus, initialQuery = "", initialMode = "search", initialMatch, onOpenBook }: Props) {
  const formId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<BookSearchResult[]>(initialMatch?.rows ?? []);
  const [selected, setSelected] = useState(initialMode === "manual" || Boolean(initialMatch));
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(initialMode === "ai" ? true : null);
  const [activeMode, setActiveMode] = useState<"catalog" | "ai">(initialMode === "ai" ? "ai" : "catalog");
  const [searched, setSearched] = useState(false);
  const [reviewResult, setReviewResult] = useState<BookSearchResult | null>(initialMatch?.row ?? null);
  const generation = useRef(0);
  const started = useRef(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchRequest = useRef<AbortController | null>(null);

  useEffect(() => () => {
    started.current = false;
    clearTimeout(debounce.current);
    searchRequest.current?.abort();
  }, []);
  const matchingRows = reviewResult ? results.filter(row => canGroup(row, reviewResult)) : [];
  const existing = reviewResult?.book ?? matchingRows.find(row => row.book)?.book;
  const calibreMatches = matchingRows.flatMap(row => row.calibre && importableFormats(row.calibre).length ? [row.calibre] : []);
  const calibre = reviewResult?.calibre ?? (calibreMatches.length === 1 ? calibreMatches[0] : undefined);
  const linkedFormats = importableFormats(calibre);
  const importId = !existing && linkedFormats.length ? calibre?.id ?? null : null;
  const [formats, setFormats] = useState<string[] | null>(null);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => setAiEnabled(false));
    getEbookStorage().then(() => {
      setFormats(calibreFormats);
    }).catch(() => setStorageError(true));
  }, []);
  const [aiResults, setAiResults] = useState<AiLookupCandidate[] | null>(null);
  const [aiDraft, setAiDraft] = useState<AiLookupCandidate | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const noCatalogMatches = activeMode === "catalog" && searched && !searching && !lookupError && !results.length;
  const [canRetryLocally, setCanRetryLocally] = useState(false);
  const [form, setForm] = useState<Partial<Book>>({
    status: "TBR", genres: [], lists: [],
    ...(initialMode === "manual" && (/^https?:\/\//i.test(initialQuery) ? { source_url: initialQuery } : { title: initialQuery })),
  });
  const [ebookFile, setEbookFile] = useState<File | null>(null);
  const [savedBook, setSavedBook] = useState<Book | null>(null);
  const saveInProgress = useRef(false);
  const [saving, setSaving] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showCoverSearch, setShowCoverSearch] = useState(false);
  const [titleInvalid, setTitleInvalid] = useState(false);
  const lookupInput = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const authorReview = useAuthorReview();

  useEffect(() => {
    if (selected) titleInput.current?.focus({ preventScroll: true });
    else lookupInput.current?.focus({ preventScroll: true });
  }, [selected]);

  const attachmentStatus = storageError ? "Could not load ebook storage settings."
    : formats === null ? "Checking ebook storage…"
    : formats.length === 0 ? "Calibre storage is unavailable. Check File Storage in Settings."
    : formats.map((extension) => extension.slice(1).toUpperCase()).join(", ");

  const search = async (mode: "catalog" | "ai", localOnly = false, term = query.trim()) => {
    clearTimeout(debounce.current);
    if (!term) return;
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    const request = ++generation.current;
    const isCurrent = () => request === generation.current && !controller.signal.aborted;
    setSearching(true);
    setSearched(true);
    setActiveMode(mode);
    setResults([]);
    setAiResults(null);
    setLookupError(null);
    setCanRetryLocally(false);

    if (mode === "catalog") {
      const { rows, errors } = await searchAllBookSources(term, controller.signal, rows => {
        if (isCurrent()) setResults(rows);
      });
      if (!isCurrent()) return;
      setResults(rows);
      if (errors.length) setLookupError(`Could not search ${errors.join(", ")}.`);
    } else {
      const [library, ai] = await Promise.allSettled([
        getBooks({ search: term, limit: 20 }, controller.signal),
        askAiIntegration(term, localOnly),
      ]);
      if (!isCurrent()) return;
      const errors: string[] = [];
      if (library.status === "fulfilled") setResults(librarySearchRows(library.value.books));
      else errors.push("Bombadil");
      if (ai.status === "fulfilled") setAiResults(ai.value);
      else {
        errors.push("AI");
        const error: unknown = ai.reason;
        if (!localOnly && !/^https?:\/\//i.test(term)
          && error instanceof ApiError && error.status === 502
          && error.message.startsWith("The model returned no web search sources")) {
          setCanRetryLocally(true);
        }
      }
      if (errors.length) setLookupError(`Could not search ${errors.join(", ")}.`);
    }
    setSearching(false);
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initialMatch) pickResult(initialMatch.row);
    else if (initialMode !== "manual" && initialQuery.trim()) {
      void search(initialMode === "ai" ? "ai" : "catalog");
    }
  });

  const pickAi = (candidate: AiLookupCandidate) => {
    setReviewResult(candidate);
    setAiDraft(candidate);
    authorReview.start(candidate.author);
    setSelected(true);
    setForm({
      title: candidate.title,
      author: candidate.author,
      item_type: candidate.item_type,
      year_published: candidate.year,
      isbn: candidate.isbn,
      pages: candidate.pages,
      edition: candidate.edition,
      cover_url: candidate.cover_url,
      source_url: candidate.source_url,
      genres: candidate.genres,
      status: "TBR",
      lists: [],
    });
  };

  const pick = (r: OpenLibraryResult) => {
    setAiDraft(null);
    authorReview.start(r.author);
    setSelected(true);
    setForm({
      title: r.title,
      item_type: "Book",
      author: r.author ?? "",
      isbn: r.isbn ?? "",
      year_published: r.year ?? undefined,
      pages: r.pages ?? undefined,
      cover_url: r.cover_url ?? "",
      genres: r.genres,
      lists: [],
      status: "TBR",
    });
  };

  function pickResult(row: BookSearchResult) {
    if (row.book) {
      onOpenBook(row.book);
      return;
    }
    setSaveError(null);
    pick(row.catalog ?? { title: row.title, author: row.author, genres: [], isbn: null, year: null, pages: null, cover_url: null, ol_key: null });
    setReviewResult(row);
  }

  const set = (field: keyof Book, value: unknown) =>
    setForm((f) => ({ ...f, [field]: value }));

  const save = async (preferred?: string | null) => {
    const title = form.title?.trim();
    if (saveInProgress.current) return;
    if (!title) {
      setTitleInvalid(true);
      titleInput.current?.focus();
      return;
    }
    if (importId === null && !savedBook && authorReview.pending) return;
    if (importId === null && !savedBook && authorReview.blocked && preferred === undefined) {
      setReviewOpen(true);
      return;
    }
    saveInProgress.current = true;
    setSaving(true);
    setSaveError(null);
    let book = savedBook;
    try {
      if (importId !== null) {
        await importCalibre([importId]);
        onClose();
        return;
      }
      if (!book) {
        book = await createBook({
          ...form, title,
          ...(preferred && authorReview.author && { author: preferred, author_variant: authorReview.author }),
        });
        setSavedBook(book);
      }
      if (ebookFile) {
        book = await uploadEbook(book.id, ebookFile);
      }
      onAdded(book);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : book ? "Could not attach the eBook." : "Could not add the item.");
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  };

  const close = () => {
    if (saveInProgress.current) return;
    if (savedBook) onAdded(savedBook);
    onClose();
  };

  const enterManually = () => {
    setReviewResult(null);
    setAiDraft(null);
    authorReview.start(null);
    setSelected(true);
    const link = /^https?:\/\//i.test(query.trim());
    setForm({ title: link ? "" : query, source_url: link ? query.trim() : null, genres: [], lists: [], status: "TBR" });
  };

  async function submitSearch() {
    if (!query.trim() || searching) return;
    if (!noCatalogMatches) {
      void search(activeMode);
      return;
    }
    const request = generation.current;
    const enabled = aiEnabled ?? await getAiIntegrationStatus().then(status => status.enabled).catch(() => false);
    if (request !== generation.current || !lookupInput.current) return;
    if (enabled) void search("ai");
    else enterManually();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        aria-describedby={undefined}
        onEscapeKeyDown={keepLabelPickerOpen}
        onCloseAutoFocus={restoreFocus ? (event) => { event.preventDefault(); restoreFocus(); } : undefined}
        className="flex h-dvh w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 md:h-auto md:max-h-[90dvh] md:w-[calc(100%-1.5rem)] md:max-w-2xl md:rounded-xl"
      >
        <DialogHeader className="px-6 py-4 border-b flex-shrink-0">
          <DialogTitle>{savedBook ? "Attach an eBook" : selected ? "Review item" : activeMode === "ai" ? "Ask Bombadil" : "Find or add a book"}</DialogTitle>
        </DialogHeader>

        {!selected ? (
          <div className="p-6 space-y-4 overflow-y-auto">
            <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void submitSearch(); }}>
              <Input ref={lookupInput} className="min-w-0 flex-1" aria-label={activeMode === "ai" ? "Ask Bombadil" : "Find or add a book"} enterKeyHint="search"
                placeholder={activeMode === "ai" ? "Title, author, or clues" : "Title or author"} value={query} onKeyDown={event => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submitSearch();
                  }
                }} onChange={event => {
                  generation.current++;
                  searchRequest.current?.abort();
                  clearTimeout(debounce.current);
                  const value = event.target.value;
                  const term = value.trim();
                  setQuery(value);
                  setResults([]);
                  setAiResults(null);
                  setSearching(activeMode === "catalog" && Boolean(term));
                  setSearched(false);
                  setLookupError(null);
                  if (term && activeMode === "catalog") debounce.current = setTimeout(() => void search("catalog", false, term), BOOK_SEARCH_DELAY);
                }} />
            </form>
            {aiEnabled && activeMode === "catalog" && !noCatalogMatches && <Button variant="ghost" disabled={!query.trim()} onClick={() => void search("ai")}><Sparkles aria-hidden />Ask Bombadil</Button>}
            {saveError && <p role="status">{saveError}</p>}
            {lookupError && <p role="status">{lookupError} <Button variant="outline" onClick={() => void search(activeMode)}>Retry</Button></p>}
            {lookupError && canRetryLocally && <Button variant="outline" onClick={() => void search("ai", true)}>Ask without web search</Button>}
            {aiResults?.length === 0 && (
              <p className="text-sm text-muted-foreground">No reliable matches. Try adding a creator, publisher, or edition, or add the item manually.</p>
            )}
            {aiResults && aiResults.length > 0 && (
              <ul className="space-y-2">
                {aiResults.map((candidate, index) => (
                  <li key={`${candidate.title}-${index}`}>
                    <button type="button" onClick={() => pickAi(candidate)} className="flex w-full gap-3 rounded-lg border p-3 text-left hover:bg-muted">
                      <BookCover url={candidate.cover_url} title={candidate.title} author={candidate.author} size="sm" />
                      <span className="min-w-0">
                        <span className="block break-words font-medium">{candidate.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[candidate.author, candidate.item_type, candidate.year, candidate.edition, !candidate.sources.length && "Unverified"].filter(Boolean).join(" · ")}
                        </span>
                        {(candidate.pages || candidate.isbn || candidate.genres.length > 0) && (
                          <span className="mt-1 block break-words text-xs text-muted-foreground">
                            {[
                              candidate.pages ? `${candidate.pages} pages` : null,
                              candidate.isbn ? `ISBN ${candidate.isbn}` : null,
                              ...candidate.genres,
                            ].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {groupSearchResults(results).map(group => (
              <section key={group.label} aria-label={group.label} className="space-y-1">
                <h3 className="px-2 text-sm font-medium text-muted-foreground">{group.label}</h3>
                {group.rows.map((row, index) => (
                  <button type="button" key={row.book ? `book-${row.book.id}` : row.calibre ? `calibre-${row.calibre.id}` : row.catalog?.ol_key ?? index}
                    className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted"
                    onClick={() => pickResult(row)}>
                    <span aria-hidden="true" className="shrink-0">
                      <BookCover url={row.book?.cover_url ?? (row.book?.calibre_cover_url ? null : row.catalog?.cover_url ?? null)}
                        calibreCoverUrl={row.book?.calibre_cover_url} title={row.title} author={row.author} size="sm" className="h-15 w-10" />
                    </span>
                    <span className="min-w-0">
                      <span className="line-clamp-2 font-[family-name:var(--font-serif)] text-base font-semibold leading-tight [overflow-wrap:anywhere]">{row.title}</span>
                      {!row.book && row.catalog?.subtitle && (
                        <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">{row.catalog.subtitle}</span>
                      )}
                      <span className="mt-1 block text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                        {[
                          row.author,
                          row.book?.status,
                          !row.book && row.catalog?.year,
                        ].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    {importableFormats(row.calibre).length > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="ml-auto shrink-0 text-muted-foreground">
                            <FileCheck aria-hidden="true" className="size-4" />
                            <span className="sr-only">Matching file found in Calibre</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipPortal>
                          <TooltipContent className="z-[60] max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal break-words p-3 text-sm leading-relaxed">
                            Matching file found in Calibre
                          </TooltipContent>
                        </TooltipPortal>
                      </Tooltip>
                    )}
                  </button>
                ))}
              </section>
            ))}
            {searching && activeMode === "ai" ? <BombadilLoading /> : (
              <p role="status" className="text-sm text-muted-foreground">
                {searching ? "Looking for more matches…" : noCatalogMatches
                  ? aiEnabled ? "No title or author matches. Ask Bombadil if you remember the plot or other clues." : "No title or author matches. Try a shorter title or the author’s name."
                  : ""}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {aiEnabled && noCatalogMatches && (
                <Button variant="ghost" onClick={() => void search("ai")}><Sparkles aria-hidden />Ask Bombadil</Button>
              )}
              <Button variant="outline" onClick={enterManually}>Add manually</Button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {existing && <Button variant="outline" onClick={() => onOpenBook(existing)}>Open existing book</Button>}
            {!savedBook && (
              <fieldset disabled={saving || importId !== null} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor={`${formId}-title`}>Title <span className="text-muted-foreground">(required)</span></Label>
                    <Input ref={titleInput} id={`${formId}-title`} required value={form.title ?? ""}
                      aria-invalid={titleInvalid || undefined}
                      aria-describedby={titleInvalid ? `${formId}-title-error` : undefined}
                      onChange={(event) => { set("title", event.target.value); setTitleInvalid(false); }} />
                    {titleInvalid && <p id={`${formId}-title-error`} role="alert" className="text-sm text-destructive">Enter a title.</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${formId}-author`}>Author</Label>
                    <Input id={`${formId}-author`} value={form.author ?? ""} onChange={(event) => {
                      authorReview.start(event.target.value);
                      set("author", event.target.value);
                    }} />
                  </div>
                  <div className="space-y-1.5">
                    <Label id={`${formId}-destination-label`} htmlFor={`${formId}-destination`}>Destination</Label>
                    <Select value={form.status ?? "TBR"} onValueChange={(v) => set("status", v as Status)}>
                      <SelectTrigger id={`${formId}-destination`} aria-labelledby={`${formId}-destination-label ${formId}-destination-value`}>
                        <SelectValue id={`${formId}-destination-value`} />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_ORDER.map((s) => <SelectItem key={s} value={s}>{s === "TBR" ? "Backlog (to read)" : s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {aiDraft && (
                  <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
                    <p>{aiDraft.sources.length ? "Review the suggested metadata before adding this item." : "Unverified suggestion. Review the details before adding this item."}</p>
                    {aiDraft.sources.length > 0 && (
                      <ul aria-label="Lookup sources" className="space-y-1">
                        {aiDraft.sources.map((source) => (
                          <li key={source.url}><a className="break-words underline underline-offset-2" href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <details className="group rounded-lg border border-border">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                    More details
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
                  </summary>
                  <div className="space-y-4 border-t px-3 py-4">
                    <div className="flex items-start">
                      <div className="flex flex-col items-center gap-1">
                        <BookCover url={form.cover_url ?? null} title={form.title ?? ""} author={form.author} size="md" />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="gap-1 text-xs h-6 px-2"
                          onClick={() => setShowCoverSearch(!showCoverSearch)}
                        >
                          <ImageIcon size={12} />
                          Change cover
                        </Button>
                      </div>
                    </div>
                    {showCoverSearch && (
                      <CoverSearchPanel
                        defaultQuery={`${form.title ?? ""} ${form.author ?? ""}`.trim()}
                        isbn={form.isbn ?? undefined}
                        onSelect={(url) => { set("cover_url", url); setShowCoverSearch(false); }}
                        onClose={() => setShowCoverSearch(false)}
                      />
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label>Type</Label>
                        <Select value={form.item_type ?? "none"} onValueChange={(value) => set("item_type", value === "none" ? null : value as ItemType)}>
                          <SelectTrigger aria-label="Reading item type"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unspecified</SelectItem>
                            {ITEM_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${formId}-source-url`}>Source URL</Label>
                        <Input id={`${formId}-source-url`} type="url" value={form.source_url ?? ""} onChange={(e) => set("source_url", e.target.value || null)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${formId}-pages`}>Pages</Label>
                        <Input id={`${formId}-pages`} type="number" value={form.pages ?? ""} onChange={(e) => set("pages", e.target.value ? +e.target.value : null)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${formId}-year`}>Year</Label>
                        <Input id={`${formId}-year`} type="number" value={form.year_published ?? ""} onChange={(e) => set("year_published", e.target.value ? +e.target.value : null)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${formId}-isbn`}>ISBN</Label>
                        <Input id={`${formId}-isbn`} value={form.isbn ?? ""} onChange={(e) => set("isbn", e.target.value || null)} />
                      </div>
                    </div>

                    {aiDraft && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="lookup-edition">Edition</Label>
                          <Input id="lookup-edition" value={form.edition ?? ""} onChange={(event) => set("edition", event.target.value || null)} />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="lookup-cover">Cover URL</Label>
                          <Input id="lookup-cover" type="url" value={form.cover_url ?? ""} onChange={(event) => set("cover_url", event.target.value || null)} />
                        </div>
                      </div>
                    )}

                    <BookLabelPicker kind="genre" selected={form.genres ?? []} onChange={(value) => set("genres", value)} />
                    <BookLabelPicker kind="list" selected={form.lists ?? []} onChange={(value) => set("lists", value)} />
                  </div>
                </details>
              </fieldset>
            )}
            {savedBook && <p className="text-sm">“{savedBook.title}” was added to your library.</p>}
            <fieldset disabled={saving} className="space-y-1.5">
              <legend className="text-sm font-medium">eBook File (optional)</legend>
              {importId !== null ? (
                <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">
                  <FileCheck aria-hidden="true" className="size-4 shrink-0" />
                  <span>Calibre · {linkedFormats.join(", ")}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {!existing && !calibre && calibreMatches.length > 1 && (
                    <p className="basis-full text-sm text-muted-foreground">Multiple Calibre editions match. Go back and choose the edition you want to import.</p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="max-w-full gap-1"
                    disabled={!formats?.length}
                    aria-describedby={`${formId}-attachment-formats`}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span className="truncate">{ebookFile ? ebookFile.name : "Choose file"}</span>
                  </Button>
                  {ebookFile && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => { setEbookFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}
                    >
                      Remove
                    </Button>
                  )}
                  <span id={`${formId}-attachment-formats`} role="status" className="text-xs text-muted-foreground">
                    {attachmentStatus}
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={formats?.join(",")}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (!formats?.some((ext) => file.name.toLowerCase().endsWith(ext))) {
                        e.target.value = "";
                        setEbookFile(null);
                        setSaveError("Choose a file in one of the supported formats.");
                        return;
                      }
                      setSaveError(null);
                      setEbookFile(file);
                    }}
                    className="hidden"
                  />
                </div>
              )}
            </fieldset>
          </div>
        )}

        {selected && (
          <DialogFooter className="shrink-0 flex-row flex-wrap justify-end gap-2 border-t px-4 py-3 sm:space-x-0 sm:px-6">
            {saveError && <p role="alert" className="basis-full text-sm text-destructive">{saveError}</p>}
            {savedBook ? (
              <Button variant="ghost" disabled={saving} onClick={close}>Done</Button>
            ) : (
              <Button variant="ghost" className="min-h-11 md:min-h-0" disabled={saving} onClick={() => { if (initialMatch) { onClose(); return; } setSelected(false); setSaveError(null); setTitleInvalid(false); setShowCoverSearch(false); authorReview.start(null); }}>Back</Button>
            )}
            <Button className="min-h-11 md:min-h-0" onClick={() => save()} disabled={saving || Boolean(existing && !savedBook) || (savedBook ? !ebookFile : importId === null && authorReview.pending)}>
              {savedBook ? (saving ? "Attaching…" : "Retry attachment") : (importId !== null ? "Done" : saving ? "Adding…" : form.status === "TBR" ? "Add to backlog" : "Add item")}
            </Button>
          </DialogFooter>
        )}
        {reviewOpen && <AuthorReviewDialog review={authorReview} onClose={() => setReviewOpen(false)} onChoose={(preferred) => {
          setReviewOpen(false);
          save(preferred);
        }} />}
      </DialogContent>
    </Dialog>
  );
}
