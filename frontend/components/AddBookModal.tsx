"use client";

import { ApiError, createBook, askAiIntegration, getAiIntegrationStatus, getEbookStorage, searchOpenLibrary, uploadEbook } from "@/lib/api";
import { AiLookupCandidate, Book, ITEM_TYPES, ItemType, OpenLibraryResult, Status, STATUS_ORDER } from "@/lib/types";
import { ChevronDown, ImageIcon, Search, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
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
import CalibrePicker from "./CalibrePicker";
import BookCover from "./BookCover";
import BookLabelPicker, { keepLabelPickerOpen } from "./BookLabelPicker";
import CoverSearchPanel from "./CoverSearchPanel";
import { AuthorReviewDialog } from "./AuthorMatchReview";
import { useAuthorReview } from "@/lib/useAuthorReview";

const calibreFormats = [".epub", ".pdf", ".mobi", ".azw3", ".cbz", ".cbr", ".fb2"];


interface Props {
  onClose: () => void;
  onAdded: (book: Book) => void;
  restoreFocus?: () => void;
}

export default function AddBookModal({ onClose, onAdded, restoreFocus }: Props) {
  const [connected,setConnected] = useState(false);
  const [showCalibre,setShowCalibre] = useState(false);
  const formId = useId();
  const [query, setQuery] = useState("");
  const [authorQuery, setAuthorQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<OpenLibraryResult[]>([]);
  const [selected, setSelected] = useState(false);
  const [preferredLookupMode, setLookupMode] = useState<"catalog" | "ai">("ai");
  const [aiEnabled, setAiEnabled] = useState(false);
  const lookupMode = aiEnabled ? preferredLookupMode : "catalog";
  const [formats, setFormats] = useState<string[] | null>(null);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => {});
    getEbookStorage().then(({ calibre_available }) => {
      setFormats(calibreFormats);
      setConnected(calibre_available);
    }).catch(() => setStorageError(true));
  }, []);
  const [aiResults, setAiResults] = useState<AiLookupCandidate[] | null>(null);
  const [aiDraft, setAiDraft] = useState<AiLookupCandidate | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [canRetryLocally, setCanRetryLocally] = useState(false);
  const [form, setForm] = useState<Partial<Book>>({ status: "TBR", genres: [], lists: [] });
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

  const search = async (localOnly = false) => {
    if (!query.trim() || searching) return;
    setSearching(true);
    setLookupError(null);
    setCanRetryLocally(false);
    try {
      if (lookupMode === "ai") {
        setAiResults(null);
        setAiResults(await askAiIntegration(query.trim(), localOnly));
      } else {
        setResults(await searchOpenLibrary(query, authorQuery || undefined));
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Could not complete the lookup.");
      setCanRetryLocally(
        lookupMode === "ai" && !localOnly && !/^https?:\/\//i.test(query.trim())
        && err instanceof ApiError && err.status === 502
        && err.message.startsWith("The model returned no web search sources")
      );
    } finally {
      setSearching(false);
    }
  };

  const pickAi = (candidate: AiLookupCandidate) => {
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
    if (!savedBook && authorReview.pending) return;
    if (!savedBook && authorReview.blocked && preferred === undefined) {
      setReviewOpen(true);
      return;
    }
    saveInProgress.current = true;
    setSaving(true);
    setSaveError(null);
    let book = savedBook;
    try {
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
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl p-0"
      >
        <DialogHeader className="px-6 py-4 border-b flex-shrink-0">
          <DialogTitle>{savedBook ? "Attach an eBook" : "Add a reading item"}</DialogTitle>
        </DialogHeader>

        {!selected ? (
          <div className="p-6 space-y-4 overflow-y-auto">
            {connected && <Button variant="outline" aria-expanded={showCalibre} onClick={()=>setShowCalibre(!showCalibre)}>Import from Calibre</Button>}
            {showCalibre && <CalibrePicker />}
            <div className="flex flex-wrap items-center gap-2">
              {aiEnabled && <Button size="sm" variant={lookupMode === "ai" ? "secondary" : "ghost"} aria-pressed={lookupMode === "ai"} disabled={searching} onClick={() => { setLookupMode("ai"); setLookupError(null); setCanRetryLocally(false); }}>
                <Sparkles size={14} /> AI Integration
              </Button>}
              <Button size="sm" variant={lookupMode === "catalog" ? "secondary" : "ghost"} aria-pressed={lookupMode === "catalog"} disabled={searching} onClick={() => { setLookupMode("catalog"); setLookupError(null); setCanRetryLocally(false); }}>
                Book catalog
              </Button>
              {lookupMode === "ai" && <Link href="/settings#ai" className="ml-auto text-xs underline underline-offset-2">AI Integration settings</Link>}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                ref={lookupInput}
                className="flex-1"
                aria-label={lookupMode === "ai" ? "Title, link or clue" : "Search by title"}
                placeholder={lookupMode === "ai" ? "Title, link or clue…" : "Search by title…"}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setLookupError(null); setCanRetryLocally(false); }}
                onKeyDown={(e) => e.key === "Enter" && search()}
                autoFocus
              />
              <div className="flex gap-2">
                {lookupMode === "catalog" && <Input
                  className="flex-1 sm:w-36 sm:flex-none"
                  placeholder="Author (opt)"
                  value={authorQuery}
                  onChange={(e) => setAuthorQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && search()}
                />}
                <Button onClick={() => search()} disabled={searching || !query.trim()} className="gap-1 flex-shrink-0">
                  <Search size={16} />
                  {searching ? "Looking up…" : lookupMode === "ai" ? "Look up" : "Search"}
                </Button>
              </div>
            </div>

            {lookupError && (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-destructive">{lookupError}</p>
                {canRetryLocally && (
                  <Button type="button" size="sm" variant="outline" onClick={() => search(true)}>
                    Ask without web search
                  </Button>
                )}
              </div>
            )}
            {lookupMode === "ai" && aiResults?.length === 0 && (
              <p className="text-sm text-muted-foreground">No reliable matches. Try adding a creator, publisher, or edition, or add the item manually.</p>
            )}
            {lookupMode === "ai" && aiResults && aiResults.length > 0 && (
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
            {lookupMode === "catalog" && results.length > 0 && (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {results.map((r, i) => (
                  <button
                    key={i}
                    onClick={() => pick(r)}
                    className="w-full flex items-center gap-3 p-3 rounded-lg border hover:bg-[hsl(var(--muted))] hover:border-[hsl(var(--primary))] transition-colors text-left"
                  >
                    <BookCover url={r.cover_url} title={r.title} author={r.author} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{r.title}</div>
                      {r.author && <div className="text-xs text-[hsl(var(--muted-foreground))]">{r.author}</div>}
                      <div className="text-xs text-[hsl(var(--muted-foreground))]/60">{[r.year, r.pages ? `${r.pages} pages` : null].filter(Boolean).join(" · ")}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <Button variant="outline" onClick={enterManually}>Add manually</Button>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {!savedBook && (
              <fieldset disabled={saving} className="space-y-4">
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
            <Button className="min-h-11 md:min-h-0" onClick={() => save()} disabled={saving || (savedBook ? !ebookFile : authorReview.pending)}>
              {savedBook ? (saving ? "Attaching…" : "Retry attachment") : (saving ? "Adding…" : "Add item")}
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
