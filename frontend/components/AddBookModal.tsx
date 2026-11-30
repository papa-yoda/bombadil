"use client";

import { ApiError, createBook, askAiIntegration, getAiIntegrationStatus, searchOpenLibrary, uploadEbook } from "@/lib/api";
import { AiLookupCandidate, Book, ITEM_TYPES, ItemType, OpenLibraryResult, Status, STATUS_ORDER } from "@/lib/types";
import { ImageIcon, Search, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
import CoverSearchPanel from "./CoverSearchPanel";

interface Props {
  onClose: () => void;
  onAdded: (book: Book) => void;
  lists: string[];
}

const GENRES = [
  "Fiction", "Non-Fiction", "Fantasy", "Science Fiction", "Literary Fiction",
  "Mystery", "Thriller", "Romance", "Horror", "Historical Fiction",
  "Biography", "Philosophy", "Religion", "Self-Help", "Poetry",
];

export default function AddBookModal({ onClose, onAdded, lists }: Props) {
  const [query, setQuery] = useState("");
  const [authorQuery, setAuthorQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<OpenLibraryResult[]>([]);
  const [selected, setSelected] = useState(false);
  const [preferredLookupMode, setLookupMode] = useState<"catalog" | "ai">("ai");
  const [aiEnabled, setAiEnabled] = useState(false);
  const lookupMode = aiEnabled ? preferredLookupMode : "catalog";
  useEffect(() => {
    getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => {});
  }, []);
  const [aiResults, setAiResults] = useState<AiLookupCandidate[] | null>(null);
  const [aiDraft, setAiDraft] = useState<AiLookupCandidate | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [canRetryLocally, setCanRetryLocally] = useState(false);
  const [form, setForm] = useState<Partial<Book>>({ status: "TBR", genres: [], lists: [] });
  const [ebookFile, setEbookFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showCoverSearch, setShowCoverSearch] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const toggleGenre = (g: string) =>
    set("genres", form.genres?.includes(g)
      ? form.genres.filter((x) => x !== g)
      : [...(form.genres ?? []), g]);

  const toggleList = (l: string) =>
    set("lists", form.lists?.includes(l)
      ? form.lists.filter((x) => x !== l)
      : [...(form.lists ?? []), l]);

  const save = async () => {
    if (!form.title?.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      let book = await createBook({ ...form, title: form.title.trim() });
      if (ebookFile) {
        book = await uploadEbook(book.id, ebookFile);
      }
      onAdded(book);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not add the item.");
    } finally {
      setSaving(false);
    }
  };

  const enterManually = () => {
    setAiDraft(null);
    setSelected(true);
    const link = /^https?:\/\//i.test(query.trim());
    setForm({ title: link ? "" : query, source_url: link ? query.trim() : null, genres: [], lists: [], status: "TBR" });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="px-6 py-4 border-b flex-shrink-0">
          <DialogTitle>Add a reading item</DialogTitle>
        </DialogHeader>

        {!selected ? (
          <div className="p-6 space-y-4 overflow-y-auto">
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
                      <BookCover url={candidate.cover_url} title={candidate.title} size="sm" />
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
                    <BookCover url={r.cover_url} title={r.title} size="sm" />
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
            <div className="flex items-start gap-4">
              <div className="flex flex-col items-center gap-1">
                <BookCover url={form.cover_url ?? null} title={form.title ?? ""} size="md" />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="gap-1 text-xs h-6 px-2"
                  onClick={() => setShowCoverSearch(!showCoverSearch)}
                >
                  <ImageIcon size={12} />
                  Change
                </Button>
              </div>
              <div className="flex-1 space-y-2">
                <Input className="font-bold" value={form.title ?? ""} onChange={(e) => set("title", e.target.value)} placeholder="Title" />
                <Input value={form.author ?? ""} onChange={(e) => set("author", e.target.value)} placeholder="Author" />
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

            <div className="grid grid-cols-2 gap-3">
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
                <Label htmlFor="item-source-url">Source URL</Label>
                <Input id="item-source-url" type="url" value={form.source_url ?? ""} onChange={(e) => set("source_url", e.target.value || null)} />
              </div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={form.status ?? "TBR"} onValueChange={(v) => set("status", v as Status)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_ORDER.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Pages</Label>
                <Input type="number" value={form.pages ?? ""} onChange={(e) => set("pages", e.target.value ? +e.target.value : null)} />
              </div>
              <div className="space-y-1.5">
                <Label>Year</Label>
                <Input type="number" value={form.year_published ?? ""} onChange={(e) => set("year_published", e.target.value ? +e.target.value : null)} />
              </div>
              <div className="space-y-1.5">
                <Label>ISBN</Label>
                <Input value={form.isbn ?? ""} onChange={(e) => set("isbn", e.target.value || null)} />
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

            <div>
              <Label className="mb-2 block">Genres</Label>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set([...GENRES, ...(form.genres ?? [])])).map((g) => (
                  <Button key={g} type="button" size="sm"
                    variant={form.genres?.includes(g) ? "default" : "outline"}
                    onClick={() => toggleGenre(g)}
                    className="rounded-full h-7 text-xs">
                    {g}
                  </Button>
                ))}
              </div>
            </div>

            {lists.length > 0 && (
              <div>
                <Label className="mb-2 block">Lists</Label>
                <div className="flex flex-wrap gap-1.5">
                  {lists.map((l) => (
                    <Button key={l} type="button" size="sm"
                      variant={form.lists?.includes(l) ? "secondary" : "outline"}
                      onClick={() => toggleList(l)}
                      className="rounded-full h-7 text-xs">
                      {l}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>eBook File (optional)</Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} />
                  {ebookFile ? ebookFile.name : "Choose file"}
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
                <span className="text-xs text-[hsl(var(--muted-foreground))]">
                  EPUB, PDF, MOBI, AZW3
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".epub,.pdf,.mobi,.azw3,.cbz,.cbr,.fb2"
                  onChange={(e) => setEbookFile(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </div>
            </div>
          </div>
        )}

        {selected && (
          <DialogFooter className="px-6 py-4 border-t flex-shrink-0">
            <Button variant="ghost" onClick={() => { setSelected(false); setSaveError(null); }}>Back</Button>
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            <Button onClick={save} disabled={saving || !form.title?.trim()}>
              {saving ? "Adding…" : "Add item"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
