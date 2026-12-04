"use client";

import { ApiError, createBook, askAiIntegration, getAiIntegrationStatus, getEbookStorage, getBooks, importCalibre, searchCalibreBooks, searchOpenLibrary, uploadEbook } from "@/lib/api";
import { AiLookupCandidate, Book, ITEM_TYPES, ItemType, OpenLibraryResult, Status, STATUS_ORDER } from "@/lib/types";
import { ChevronDown, ImageIcon, Search, Sparkles, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import BookCover from "./BookCover";
import BookLabelPicker, { keepLabelPickerOpen } from "./BookLabelPicker";
import CoverSearchPanel from "./CoverSearchPanel";
import { AuthorReviewDialog } from "./AuthorMatchReview";
import { useAuthorReview } from "@/lib/useAuthorReview";

const calibreFormats = [".epub", ".pdf", ".mobi", ".azw3", ".cbz", ".cbr", ".fb2"];


type Result = { title: string; author: string | null; catalog?: OpenLibraryResult; book?: Book; calibre?: Awaited<ReturnType<typeof searchCalibreBooks>>[number] };
function matchKey(title: string, author: string | null) {
  const normalise = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  const parts = author?.split(",") ?? [];
  const name = parts.length === 2 ? `${parts[1].trim()} ${parts[0].trim()}` : author ?? "";
  return JSON.stringify([normalise(title), normalise(name)]);
}

function canGroup(first: Result, second: Result) {
  const isbn = (row: Result) => (row.catalog?.isbn ?? row.book?.isbn)?.replace(/[\s-]/g, "").toUpperCase();
  const a = isbn(first);
  const b = isbn(second);
  return Boolean(first.author && second.author
    && matchKey(first.title, first.author) === matchKey(second.title, second.author)
    && (!a || !b || a === b));
}

interface Props {
  initialQuery?: string;
  initialMode?: "search" | "catalog" | "ai" | "manual";
  onOpenBook: (book: Book) => void;
  onClose: () => void;
  onAdded: (book: Book) => void;
  restoreFocus?: () => void;
}

export default function AddBookModal({ onClose, onAdded, restoreFocus, initialQuery = "", initialMode = "search", onOpenBook }: Props) {
  const formId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [selected, setSelected] = useState(initialMode === "manual");
  const [aiEnabled, setAiEnabled] = useState(initialMode === "ai");
  const [activeMode, setActiveMode] = useState<"catalog" | "ai">("catalog");
  const [searched, setSearched] = useState(false);
  const [reviewResult, setReviewResult] = useState<Result | null>(null);
  const [importId, setImportId] = useState<number | null>(null);
  const generation = useRef(0);
  const started = useRef(false);
  const matchingRows = reviewResult ? results.filter(row => canGroup(row, reviewResult)) : [];
  const existing = reviewResult?.book ?? matchingRows.find(row => row.book)?.book;
  const calibreOptions = [...new Map([reviewResult, ...matchingRows].flatMap(row => row?.calibre ? [[row.calibre.id, row.calibre] as const] : [])).values()];
  const [formats, setFormats] = useState<string[] | null>(null);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => {});
    getEbookStorage().then(() => {
      setFormats(calibreFormats);
    }).catch(() => setStorageError(true));
  }, []);
  const [aiResults, setAiResults] = useState<AiLookupCandidate[] | null>(null);
  const [aiDraft, setAiDraft] = useState<AiLookupCandidate | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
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

  const search = async (mode: "catalog" | "ai", localOnly = false) => {
    const term = query.trim();
    if (!term) return;
    const request = ++generation.current;
    setSearching(true);
    setSearched(true);
    setActiveMode(mode);
    setResults([]);
    setAiResults(null);
    setLookupError(null);
    setCanRetryLocally(false);

    function merge(incoming: Result[]) {
      if (request !== generation.current) return;
      setResults(current => {
        const next = [...current];
        for (const row of incoming) {
          const index = row.author ? next.findIndex(other =>
            canGroup(other, row)
            && !(row.catalog && other.catalog) && !(row.book && other.book)
            && !(row.calibre && other.calibre)) : -1;
          if (index < 0) next.push(row);
          else next[index] = { ...next[index], ...row };
        }
        return next;
      });
    }

    async function lookup(label: string, load: () => Promise<void>) {
      try {
        await load();
      } catch (error) {
        if (request !== generation.current) return;
        setLookupError(previous => [previous, `Could not search ${label}.`].filter(Boolean).join(" "));
        if (mode === "ai" && !localOnly && !/^https?:\/\//i.test(term)
          && error instanceof ApiError && error.status === 502
          && error.message.startsWith("The model returned no web search sources")) {
          setCanRetryLocally(true);
        }
      }
    }

    await Promise.all([
      lookup("your library", async () => merge((await getBooks({ search: term, limit: 20 })).books.map(book => ({ title: book.title, author: book.author, book })))),
      ...(mode === "ai" ? [lookup("AI", async () => {
        const found = await askAiIntegration(term, localOnly);
        if (request === generation.current) setAiResults(found);
      })] : [
        lookup("the book catalog", async () => merge((await searchOpenLibrary(term)).map(catalog => ({ title: catalog.title, author: catalog.author, catalog })))),
        lookup("Calibre", async () => {
          if ((await getEbookStorage()).calibre_available) {
            merge((await searchCalibreBooks(term)).map(calibre => ({ title: calibre.title, author: calibre.author, calibre })));
          }
        }),
      ]),
    ]);
    if (request === generation.current) setSearching(false);
  };

  useEffect(() => {
    if (!started.current && (initialMode === "catalog" || initialMode === "ai")) {
      started.current = true;
      void search(initialMode);
    }
  });

  const pickAi = (candidate: AiLookupCandidate) => {
    setReviewResult(candidate);
    setImportId(null);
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
        const { queued } = await importCalibre([importId]);
        setSaveError(queued ? "Calibre import queued. See Sync for progress." : "This Calibre import is already queued or recorded.");
        setImportId(null);
        setSelected(false);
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
    setImportId(null);
    setAiDraft(null);
    authorReview.start(null);
    setSelected(true);
    const link = /^https?:\/\//i.test(query.trim());
    setForm({ title: link ? "" : query, source_url: link ? query.trim() : null, genres: [], lists: [], status: "TBR" });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        aria-describedby={undefined}
        onEscapeKeyDown={keepLabelPickerOpen}
        onCloseAutoFocus={restoreFocus ? (event) => { event.preventDefault(); restoreFocus(); } : undefined}
        className="flex h-dvh w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 md:h-auto md:max-h-[90dvh] md:w-[calc(100%-1.5rem)] md:max-w-2xl md:rounded-xl"
      >
        <DialogHeader className="px-6 py-4 border-b flex-shrink-0">
          <DialogTitle>{savedBook ? "Attach an eBook" : selected ? "Review item" : "Find or add a book"}</DialogTitle>
        </DialogHeader>

        {!selected ? (
          <div className="p-6 space-y-4 overflow-y-auto">
            <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void search("catalog"); }}>
              <Input ref={lookupInput} className="min-w-0 flex-1" aria-label="Find or add a book"
                placeholder="Title, author, ISBN, or link" value={query} onChange={event => {
                  generation.current++;
                  setQuery(event.target.value);
                  setResults([]);
                  setAiResults(null);
                  setSearching(false);
                  setSearched(false);
                  setLookupError(null);
                }} />
              <Button disabled={!query.trim()}><Search aria-hidden />Search all sources</Button>
            </form>
            {aiEnabled && <Button variant="ghost" disabled={!query.trim()} onClick={() => void search("ai")}><Sparkles aria-hidden />Ask AI</Button>}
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
            {results.map((row, index) => (
              <button type="button" key={index} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted"
                onClick={() => {
                  if (row.book) { onOpenBook(row.book); return; }
                  setSaveError(null);
                  setImportId(null);
                  pick(row.catalog ?? { title: row.title, author: row.author, genres: [], isbn: null, year: null, pages: null, cover_url: null, ol_key: "" });
                  setReviewResult(row);
                }}>
                <BookCover url={row.book?.cover_url ?? row.catalog?.cover_url ?? null} title={row.title} author={row.author} size="sm" />
                <span><span className="block font-medium">{row.title}</span>
                  <span className="text-sm text-muted-foreground">{[row.author, row.book ? "In your library" : row.calibre ? "Calibre ebook available" : row.catalog?.year, row.catalog?.isbn && `ISBN ${row.catalog.isbn}`].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            ))}
            <p role="status" className="text-sm text-muted-foreground">{searching ? "Looking for more matches…" : searched && !lookupError && !results.length && !aiResults?.length ? "No matches. Try adding the author or using an ISBN." : ""}</p>
            <Button variant="outline" onClick={enterManually}>Add manually</Button>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {existing && <Button variant="outline" onClick={() => onOpenBook(existing)}>Open existing book</Button>}
            {!existing && !savedBook && calibreOptions.map(calibre => (
              <label key={calibre.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={importId === calibre.id} onChange={event => setImportId(event.target.checked ? calibre.id : null)} />
                Import the Calibre ebook{calibre.formats?.length ? ` (${calibre.formats.join(", ")})` : ""}
              </label>
            ))}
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
              <Label>eBook File (optional)</Label>
              <div className="flex flex-wrap items-center gap-2">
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
            </fieldset>
          </div>
        )}

        {selected && (
          <DialogFooter className="shrink-0 flex-row flex-wrap justify-end gap-2 border-t px-4 py-3 sm:space-x-0 sm:px-6">
            {saveError && <p role="alert" className="basis-full text-sm text-destructive">{saveError}</p>}
            {savedBook ? (
              <Button variant="ghost" disabled={saving} onClick={close}>Done</Button>
            ) : (
              <Button variant="ghost" className="min-h-11 md:min-h-0" disabled={saving} onClick={() => { setSelected(false); setSaveError(null); setTitleInvalid(false); setShowCoverSearch(false); authorReview.start(null); }}>Back</Button>
            )}
            <Button className="min-h-11 md:min-h-0" onClick={() => save()} disabled={saving || Boolean(existing && !savedBook) || (savedBook ? !ebookFile : importId === null && authorReview.pending)}>
              {savedBook ? (saving ? "Attaching…" : "Retry attachment") : (importId !== null ? "Queue Calibre import" : saving ? "Adding…" : form.status === "TBR" ? "Add to backlog" : "Add item")}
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
