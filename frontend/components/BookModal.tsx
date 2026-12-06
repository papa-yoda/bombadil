"use client";

import { ApiError, deleteBook, deleteFormat, deleteStoredEbook, getAuthorCredit, getBook, getCalibreDownloadUrl, getStoredEbookUrl, getDocumentsForBook, getUnlinkedDocuments, KoSyncDocument, linkDocument, reindexHashes, unlinkDocument, uploadEbook, updateBook, type AuthorCredit, type AuthorCreditReview } from "@/lib/api";
import { Book, Format, ITEM_TYPES, ItemType, Status, STATUS_ORDER } from "@/lib/types";
import { Check, ChevronDown, CircleAlert, CircleCheck, Download, ImageIcon, Link2, LoaderCircle, Pause, Pencil, Play, Trash2, Unlink2, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from "@/components/ui/tooltip";
import BookCover from "./BookCover";
import BookLabelPicker, { keepLabelPickerOpen } from "./BookLabelPicker";
import CoverSearchPanel from "./CoverSearchPanel";
import RatingStars from "./RatingStars";
import SendToKOReader from "@/components/SendToKOReader";
import BookHighlights from "./BookHighlights";
import SimilarBooks from "./SimilarBooks";
import AuthorPicker from "./AuthorPicker";
import { AuthorReviewDialog } from "./AuthorMatchReview";
import { useAuthorReview } from "@/lib/useAuthorReview";
import { bookProgressPercentage, progressPercentage } from "@/lib/readingProgress";
import BookProgress from "./BookProgress";

const NUMBER_INPUT_STYLE = "[appearance:textfield] rounded-lg border-muted-foreground/60 bg-card text-card-foreground tabular-nums shadow-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

interface Props {
  book: Book;
  onClose: () => void;
  onUpdated: (book: Book, relatedBookIds?: number[]) => void;
  onImported: (book: Book) => void;
  onDeleted: (id: number) => void;
  presentation?: "sheet" | "dialog";
  restoreFocus?: () => void;
}

export default function BookModal({ book, onClose, onUpdated, onImported, onDeleted, presentation = "sheet", restoreFocus }: Props) {
  const titleInputId = useId();
  const coverUrlInputId = useId();
  const syncPanelId = useId();
  const [draft, setDraft] = useState<Partial<Book>>({});
  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editingBook, setEditingBook] = useState(false);
  const [authorCredit, setAuthorCredit] = useState<AuthorCredit | null>(null);
  const [reviewingAuthors, setReviewingAuthors] = useState(false);
  const [authorPrompt, setAuthorPrompt] = useState<{ action: "bulk" } | { action: "save"; status?: Status } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingFormat, setDeletingFormat] = useState<string | null>(null);
  const [removingFormat, setRemovingFormat] = useState(false);
  const [showCoverSearch, setShowCoverSearch] = useState(false);
  const [progressUnit, setProgressUnit] = useState<"page" | "percentage">("percentage");
  const [linkedDocs, setLinkedDocs] = useState<KoSyncDocument[] | null>(null);
  const [unlinkedDocs, setUnlinkedDocs] = useState<KoSyncDocument[] | null>(null);
  const [syncHintOpen, setSyncHintOpen] = useState(false);
  const [documentPickerOpen, setDocumentPickerOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncAction, setSyncAction] = useState<string | null>(null);
  const [matchFeedback, setMatchFeedback] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const syncButtonRef = useRef<HTMLButtonElement>(null);
  const syncPanelRef = useRef<HTMLElement>(null);
  const authorMatch = useAuthorReview();
  const form = { ...book, ...draft };
  const builtinStorage = book.ebook_storage === "builtin";
  const internal = book.internal_formats ?? (book.stored_ebook ? ["EPUB"] : []);
  const ebookFormats = [...new Set([...internal, ...book.calibre_formats])];
  const hasChanges = Object.keys(draft).length > 0;
  const isDialog = presentation === "dialog";
  const Content = isDialog ? DialogContent : SheetContent;
  const manualProgress = linkedDocs?.length === 0;
  const syncBusy = syncAction !== null;
  const synced = Boolean(linkedDocs?.length);
  const latestSync = linkedDocs?.[0]?.updated_at;
  const syncLoading = linkedDocs === null && !syncError;
  let syncStatus = synced ? "Linked to KOReader" : "Link to KOReader";
  let SyncIcon = synced ? CircleCheck : Link2;
  if (syncAction || syncLoading) {
    syncStatus = syncAction ? `KOReader sync · ${syncAction}` : "Checking KOReader sync";
    SyncIcon = LoaderCircle;
  } else if (syncError) {
    syncStatus = "KOReader sync needs attention";
    SyncIcon = CircleAlert;
  }
  if (manualProgress && unlinkedDocs !== null && !syncBusy && !syncError) {
    syncStatus = "No KOReader match. Try again.";
    SyncIcon = Unlink2;
  }
  const showReadingActions = !editingBook && draft.status === undefined;
  const totalPages = form.pages && form.pages > 0 ? form.pages : null;
  const progressBook = manualProgress ? form : book;
  const pageEntry = progressUnit === "page";
  const percentage = bookProgressPercentage(progressBook);
  const currentPage = progressBook.current_page ?? (totalPages !== null && progressBook.progress !== null
    ? Math.round(totalPages * progressBook.progress) : null);
  const progressValue = pageEntry ? currentPage : percentage;
  const resolvedAuthor = authorMatch.selection?.author ?? form.author;
  const relatedCredits = resolvedAuthor && resolvedAuthor !== book.author && authorCredit?.author === book.author
    && authorCredit.books.length > 1 ? authorCredit : null;

  useEffect(() => {
    let active = true;
    getDocumentsForBook(book.id).then((docs) => { if (active) setLinkedDocs(docs); })
      .catch(() => { if (active) setSyncError("Could not load KOReader documents."); });
    return () => { active = false; };
  }, [book.id]);

  useEffect(() => {
    if (!editingBook || !book.author) return;
    let active = true;
    getAuthorCredit(book.id).then((credit) => { if (active) setAuthorCredit(credit); })
      .catch(() => { if (active) setAuthorCredit(null); });
    return () => { active = false; };
  }, [editingBook, book.id, book.author]);

  useEffect(() => {
    if (!hasChanges) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasChanges]);

  function requestClose() {
    if (saving || uploading || removingFormat || syncBusy) return;
    if (!hasChanges || window.confirm("Close this book without saving your changes?")) onClose();
  }

  const refreshSync = async () => {
    const [docs, updated] = await Promise.all([
      getDocumentsForBook(book.id),
      getBook(book.id),
    ]);
    if (docs.length > 0) {
      setDraft((previous) => {
        const next = { ...previous };
        delete next.current_page;
        delete next.progress;
        return next;
      });
    }
    setLinkedDocs(docs);
    onUpdated(updated);
    return docs;
  };

  const runSync = async (pending: string, failure: string, action: () => Promise<void>) => {
    setSyncAction(pending);
    setSyncError(null);
    setMatchFeedback(null);
    try {
      await action();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : failure);
    } finally {
      setSyncAction(null);
      syncButtonRef.current?.focus({ preventScroll: true });
    }
  };

  const matchSync = () => runSync("Matching…", "Could not match KOReader documents.", async () => {
    setUnlinkedDocs(null);
    await reindexHashes(book.id);
    const docs = await refreshSync();
    if (docs.length && linkedDocs?.length) {
      const added = docs.filter((doc) => !linkedDocs.some((linked) => linked.document === doc.document)).length;
      setMatchFeedback(added ? `Linked ${added} new ${added === 1 ? "document" : "documents"}.` : "No new matches.");
    }
    if (!docs.length) {
      const candidates = await getUnlinkedDocuments();
      setUnlinkedDocs(candidates);
      if (candidates.length) setDocumentPickerOpen(true);
      else setSyncHintOpen(true);
    }
  });

  const set = <K extends keyof Book>(field: K, value: Book[K]) => {
    setDraft((previous) => {
      const next = { ...previous };
      const original = book[field];
      const same = value === original || (Array.isArray(value) && Array.isArray(original)
        && value.length === original.length && value.every((item) => original.includes(item)));
      if (same) {
        delete next[field];
      } else {
        next[field] = value;
      }
      return next;
    });
  };

  const cancelBookEdit = () => {
    setDraft({});
    setEditingBook(false);
    authorMatch.start(null);
    setReviewingAuthors(false);
    setAuthorPrompt(null);
    setAuthorCredit(null);
    setShowCoverSearch(false);
    setUploadError(null);
    setDeletingFormat(null);
    setConfirmDelete(false);
    setSaveError(null);
  };

  const save = async (status?: Status, authorReview?: AuthorCreditReview, preferred?: string | null) => {
    if (authorMatch.pending || saving) return;
    if (authorMatch.blocked && preferred === undefined) {
      setAuthorPrompt({ action: "save", status });
      return;
    }
    const selection = preferred === undefined ? authorMatch.selection :
      preferred && authorMatch.author ? { author: preferred, author_variant: authorMatch.author } : undefined;
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await updateBook(book.id, {
        ...draft, ...(status && { status }), ...selection, author_review: authorReview,
      });
      onUpdated(updated, authorReview?.book_ids);
      cancelBookEdit();
    } catch (err) {
      if (authorReview && err instanceof ApiError && err.status === 409) {
        setReviewingAuthors(false);
        setAuthorCredit(await getAuthorCredit(book.id).catch(() => null));
      }
      setSaveError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const updated = await uploadEbook(book.id, file);
      onUpdated(updated);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDeleteFormat = async (format: string) => {
    setRemovingFormat(true);
    setUploadError(null);
    try {
      if (internal.includes(format)) await deleteStoredEbook(book.id, format);
      else if (book.calibre_id !== null) await deleteFormat(book.calibre_id, format);
      onUpdated(await getBook(book.id));
      setDeletingFormat(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not remove the file.");
    } finally {
      setRemovingFormat(false);
    }
  };

  const handleDelete = async () => {
    await deleteBook(book.id);
    onDeleted(book.id);
    onClose();
  };

  return (
    <Sheet open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <Content
        className={isDialog
          ? "flex max-h-[min(48rem,calc(100dvh-1.5rem))] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl border-0 p-0 sm:w-[calc(100%-3rem)]"
          : "h-dvh w-full max-w-xl overflow-hidden border-l p-0 shadow-none"}
        {...(isDialog ? { showCloseButton: false } : {})}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (syncOpen && (syncPanelRef.current?.contains(document.activeElement) || document.activeElement === syncButtonRef.current)) {
            event.preventDefault();
            setSyncOpen(false);
            syncButtonRef.current?.focus();
          } else {
            keepLabelPickerOpen(event);
          }
        }}
        onCloseAutoFocus={restoreFocus ? (event) => { event.preventDefault(); restoreFocus(); } : undefined}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".epub,.pdf,.mobi,.azw3,.cbz,.cbr,.fb2"
          onChange={handleUpload}
          className="hidden"
        />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <fieldset disabled={saving} className="min-w-0 space-y-3 px-4 sm:px-6">
            <header className="relative -mx-4 border-b bg-secondary/60 px-4 pt-5 pb-4 sm:-mx-6 sm:px-6 sm:pt-6 sm:pb-5">
              <SheetClose asChild>
                <Button type="button" variant="outline" size="icon" aria-label="Close book" className="absolute right-3 top-2 size-9 rounded-full bg-card sm:right-4 sm:top-3">
                  <X />
                </Button>
              </SheetClose>
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-4 sm:gap-x-5">
                <div className="w-20 min-[375px]:w-24 sm:w-28">
                  <div className="group/cover relative">
                    <BookCover url={form.cover_url ?? null} calibreCoverUrl={form.calibre_cover_url} title={form.title ?? ""} author={form.author} size="md" className="aspect-[2/3] h-auto w-full" />
                    {editingBook && (
                      <Dialog onOpenChange={(open) => { if (!open) setShowCoverSearch(false); }}>
                        <DialogTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="absolute right-1 bottom-1 size-11 rounded-full bg-card pointer-fine:opacity-0 pointer-fine:group-hover/cover:opacity-100 pointer-fine:focus-visible:opacity-100 pointer-fine:aria-expanded:opacity-100"
                            aria-label="Edit cover"
                            title="Edit cover"
                          >
                            <ImageIcon aria-hidden="true" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent showCloseButton={false} aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
                          <DialogTitle>Edit cover</DialogTitle>
                          <div className="space-y-1.5">
                            <Label htmlFor={coverUrlInputId}>Cover URL</Label>
                            <div className="flex items-center gap-2">
                              <Input id={coverUrlInputId} inputMode="url" className="min-w-0 flex-1" value={form.cover_url ?? ""} onChange={(e) => set("cover_url", e.target.value || null)} />
                              {!showCoverSearch && (
                                <Button type="button" variant="outline" size="sm" onClick={() => setShowCoverSearch(true)}>Search covers</Button>
                              )}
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
                          <DialogClose asChild>
                            <Button type="button" className="justify-self-end">Done</Button>
                          </DialogClose>
                        </DialogContent>
                      </Dialog>
                    )}
                  </div>
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  {editingBook ? (
                    <div className="space-y-3">
                      <SheetTitle className="sr-only">Edit book</SheetTitle>
                      <div className="space-y-1.5 pt-1">
                        <Label className="block pr-10 leading-4" htmlFor={titleInputId}>Title</Label>
                        <Textarea
                          autoFocus
                          id={titleInputId}
                          rows={2}
                          className="max-h-40 min-h-10 resize-none [field-sizing:content] font-[family-name:var(--font-serif)] text-xl font-semibold leading-tight"
                          value={form.title}
                          onChange={(e) => set("title", e.target.value.replace(/[\r\n]+/g, " "))}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="block leading-4" htmlFor={`${titleInputId}-author`}>Author</Label>
                        <AuthorPicker id={`${titleInputId}-author`} value={form.author} onChange={(author, existing) => {
                          setReviewingAuthors(false);
                          authorMatch.start(existing || author === book.author ? null : author);
                          set("author", author);
                        }} />
                      </div>
                      {relatedCredits && !reviewingAuthors && (
                        <Button type="button" size="sm" variant="outline" disabled={authorMatch.pending} onClick={() => {
                          if (authorMatch.blocked) setAuthorPrompt({ action: "bulk" });
                          else setReviewingAuthors(true);
                        }}>
                          Apply to all {relatedCredits.books.length} books…
                        </Button>
                      )}
                      {relatedCredits && reviewingAuthors && (
                        <div className="space-y-2 rounded-md border p-3 text-sm">
                          <p className="break-words">Change {relatedCredits.author} to {resolvedAuthor} on these books and remember the old spelling?</p>
                          <ul className="max-h-32 list-disc overflow-y-auto pl-5">
                            {relatedCredits.books.map((item) => <li key={item.id} className="break-words">{item.title}</li>)}
                          </ul>
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="ghost" onClick={() => setReviewingAuthors(false)}>Cancel review</Button>
                            <Button type="button" size="sm" onClick={() => {
                              if (relatedCredits.author) save(undefined, {
                                author: relatedCredits.author, book_ids: relatedCredits.books.map((item) => item.id),
                              });
                            }}>Confirm and save</Button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start gap-1 pr-10">
                        <SheetTitle className="min-w-0 text-balance [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] text-2xl font-semibold leading-[1.15] tracking-tight sm:text-3xl">
                          {book.title}
                        </SheetTitle>
                      </div>
                      {book.author && <p className="mt-1.5 text-pretty [overflow-wrap:anywhere] text-base leading-snug">{book.author}</p>}
                      <p className="mt-1 text-xs leading-5 text-muted-foreground empty:hidden">{[book.format, book.pages && `${book.pages} pages`].filter(Boolean).join(" · ")}</p>
                    </>
                  )}
                  {!editingBook && (
                    <>
                      <div className="mt-2">
                        <RatingStars value={form.rating} onChange={(rating) => set("rating", rating)} size={20} />
                      </div>
                      {book.genres.length > 0 && (
                        <p aria-label="Genres" className="mt-1 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{book.genres.join(" · ")}</p>
                      )}
                    </>
                  )}
                </div>
                {editingBook && (
                  <div className="col-span-full grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 sm:grid-cols-2">
                    <Field label="Pages">
                      <Input aria-label="Pages" type="number" className={`${NUMBER_INPUT_STYLE} max-w-48`} value={form.pages ?? ""} onChange={(e) => set("pages", e.target.value ? +e.target.value : null)} />
                    </Field>
                    <Field label="Rating">
                      <div className="flex min-h-9 items-center">
                        <RatingStars value={form.rating} onChange={(rating) => set("rating", rating)} size={20} />
                      </div>
                    </Field>
                    <div className="col-span-full">
                      <BookLabelPicker kind="genre" selected={form.genres} onChange={(value) => set("genres", value)} />
                    </div>
                  </div>
                )}
              </div>
              <div role="group" aria-label="Reading progress" className="mt-4 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="flex shrink-0 items-center">
                    <Select value={form.status ?? "TBR"} onValueChange={(v) => set("status", v as Status)}>
                      <SelectTrigger className="w-auto shrink-0 gap-1.5 border-0 bg-transparent px-1 font-medium hover:bg-accent" aria-label="Reading status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_ORDER.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {showReadingActions && book.status === "Reading" && (
                      <>
                        <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Pause reading" title="Pause reading" onClick={() => save("Paused")} disabled={syncBusy || authorMatch.pending}>
                          <Pause aria-hidden="true" />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Mark finished" title="Mark finished" onClick={() => save("Finished")} disabled={syncBusy || authorMatch.pending}>
                          <Check aria-hidden="true" />
                        </Button>
                      </>
                    )}
                    {showReadingActions && (book.status === "Up Next" || book.status === "Paused") && (
                      <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Start reading" title="Start reading" onClick={() => save("Reading")} disabled={syncBusy || authorMatch.pending}>
                        <Play aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-right text-xs max-[360px]:gap-1">
                    {synced ? (
                      <span className="tabular-nums">
                        {percentage === null ? "Progress unknown" : `${percentage}% read`}
                        {currentPage !== null && ` · Page ${currentPage}${totalPages !== null ? ` of ${totalPages}` : ""}`}
                      </span>
                    ) : (
                      <>
                        <div className="flex items-center rounded-md border border-input bg-card">
                          <Input
                            type="number"
                            aria-label={pageEntry ? "Current page" : "Reading progress percentage"}
                            aria-describedby={pageEntry && totalPages === null ? `${titleInputId}-page-count` : undefined}
                            min={0}
                            max={pageEntry ? totalPages ?? undefined : 100}
                            step={1}
                            readOnly={!manualProgress || syncBusy || (pageEntry && totalPages === null)}
                            className={`${NUMBER_INPUT_STYLE} w-14 rounded-r-none border-0 bg-transparent px-2 text-right`}
                            value={progressValue ?? ""}
                            placeholder="—"
                            onChange={(event) => {
                              const value = event.currentTarget.valueAsNumber;
                              const maximum = pageEntry ? totalPages : 100;
                              if (maximum === null) return;
                              const amount = Number.isFinite(value)
                                ? Math.max(0, Math.min(maximum, Math.round(value)))
                                : null;
                              const fraction = amount === null ? null : amount / maximum;
                              set("current_page", pageEntry ? amount
                                : totalPages !== null && fraction !== null ? Math.round(totalPages * fraction) : null);
                              set("progress", fraction);
                            }}
                          />
                          <Select value={progressUnit} onValueChange={(value) => setProgressUnit(value as typeof progressUnit)}>
                            <SelectTrigger aria-label="Progress entry unit" className="w-auto gap-1 rounded-l-none border-0 bg-transparent px-2 text-xs text-muted-foreground hover:bg-accent">
                              <SelectValue>{pageEntry ? "page" : "%"}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="percentage">Percentage</SelectItem>
                              <SelectItem value="page">Page</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {pageEntry && totalPages !== null && <span className="text-muted-foreground">of {totalPages}</span>}
                      </>
                    )}
                    {manualProgress && !syncBusy && Boolean(unlinkedDocs?.length) ? (
                      <Select open={documentPickerOpen} onOpenChange={setDocumentPickerOpen} value="" onValueChange={(hash) => runSync("Linking…", "Could not link the KOReader document.", async () => {
                        await linkDocument(hash, book.id);
                        await refreshSync();
                        setUnlinkedDocs(null);
                      })}>
                        <SelectTrigger ref={syncButtonRef} aria-label="Link a KOReader document manually" title="Choose a KOReader document" className="size-9 justify-center border-0 bg-transparent p-0 hover:bg-accent pointer-coarse:size-11 [&>svg:last-child]:hidden">
                          <Unlink2 size={16} aria-hidden="true" />
                        </SelectTrigger>
                        <SelectContent className="max-w-[min(24rem,var(--radix-select-content-available-width))]">
                          {unlinkedDocs?.map((doc) => (
                            <SelectItem key={doc.document} value={doc.document} className="min-h-11 text-xs">
                              <span className="block font-medium [overflow-wrap:anywhere]">
                                {doc.title || doc.filename || `Unknown document (${doc.document.slice(0, 12)}…)`}
                              </span>
                              <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                                {[
                                  doc.title && doc.filename,
                                  doc.device,
                                  doc.percentage != null && `${progressPercentage(doc.percentage)}%`,
                                  doc.updated_at && new Date(doc.updated_at).toLocaleString(),
                                ].filter(Boolean).join(" · ")}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Tooltip open={syncHintOpen} onOpenChange={setSyncHintOpen}>
                        <TooltipTrigger asChild>
                          <Button
                            ref={syncButtonRef}
                            type="button"
                            variant="ghost"
                            size="icon"
                            className={`size-9 shrink-0 aria-expanded:bg-accent pointer-coarse:size-11 ${syncError ? "text-destructive" : synced ? "text-success-foreground" : "text-muted-foreground"}`}
                            aria-label={syncStatus}
                            aria-disabled={syncBusy || syncLoading}
                            aria-expanded={synced ? syncOpen : undefined}
                            aria-controls={synced ? syncPanelId : undefined}
                            onClick={() => {
                              if (syncBusy || syncLoading) return;
                              if (synced) setSyncOpen((open) => !open);
                              else void matchSync();
                            }}
                          >
                            <SyncIcon aria-hidden="true" className={SyncIcon === LoaderCircle ? "motion-safe:animate-spin" : undefined} />
                          </Button>
                        </TooltipTrigger>
                        {!syncOpen && (
                          <TooltipPortal>
                            <TooltipContent side="top">
                              {syncStatus}
                              {synced && latestSync && <div>Last synced {new Date(latestSync).toLocaleString()}</div>}
                            </TooltipContent>
                          </TooltipPortal>
                        )}
                      </Tooltip>
                    )}
                  </div>
                </div>
                {!synced && pageEntry && totalPages === null && (
                  <p id={`${titleInputId}-page-count`} className="text-right text-xs text-muted-foreground">Add a page count in the book header to enter a page number.</p>
                )}
                <BookProgress book={progressBook} fullWidth hideLabel={synced || !pageEntry} />
                {showReadingActions && book.status === "Reading" && linkedDocs?.[0]?.meets_completion_threshold && (
                  <p className="text-xs text-muted-foreground">KOReader is near the end. Use Mark finished to confirm.</p>
                )}
                {synced && (
                  <section ref={syncPanelRef} id={syncPanelId} aria-label="KOReader sync" hidden={!syncOpen} className="ml-auto max-w-64 text-xs">
                    <ul className="divide-y divide-border">
                      {linkedDocs?.map((doc) => (
                        <li key={doc.document} className="flex items-center justify-between gap-2 py-1">
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-medium">{doc.device || "Unknown device"}</p>
                            {doc.updated_at && (
                              <p className="text-muted-foreground">
                                Last synced <time dateTime={doc.updated_at}>{new Date(doc.updated_at).toLocaleString()}</time>
                              </p>
                            )}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="shrink-0 pointer-coarse:size-11"
                            aria-label={`Unlink KOReader document from ${doc.device || "unknown device"}`}
                            title="Unlink KOReader document"
                            disabled={syncBusy}
                            onClick={() => runSync("Unlinking…", "Could not remove the KOReader link.", async () => {
                              await unlinkDocument(doc.document, book.id);
                              setLinkedDocs((docs) => docs?.filter((item) => item.document !== doc.document) ?? null);
                              if (linkedDocs?.length === 1) setSyncOpen(false);
                              await refreshSync();
                            })}
                          >
                            <Unlink2 aria-hidden="true" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                    <Button type="button" variant="outline" size="sm" disabled={syncBusy} onClick={matchSync}>
                      Find new matches
                    </Button>
                    <p role="status" className="text-muted-foreground">{matchFeedback}</p>
                  </section>
                )}
                <span role="status" className="sr-only">{syncBusy ? syncAction : unlinkedDocs !== null && !synced ? "No automatic KOReader match." : ""}</span>
                {syncError && <p role="alert" className="max-w-64 text-xs text-destructive [overflow-wrap:anywhere]">{syncError}</p>}
              </div>
            </header>

            <section className="space-y-3" aria-labelledby="book-details-heading">
              <div className="flex items-center justify-between gap-2">
                <h3 id="book-details-heading" className="font-[family-name:var(--font-serif)] text-xl font-semibold leading-tight">
                  <button type="button" aria-expanded={detailsOpen} aria-controls={detailsId} className="flex min-h-11 items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setDetailsOpen(!detailsOpen)}>
                    Book details
                    <ChevronDown aria-hidden="true" className={`size-4 text-muted-foreground motion-safe:transition-transform ${detailsOpen ? "rotate-180" : ""}`} />
                  </button>
                </h3>
                {!editingBook && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0 text-muted-foreground"
                    aria-label="Edit book"
                    title="Edit book"
                    onClick={() => setEditingBook(true)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                )}
              </div>
              <div id={detailsId} hidden={!detailsOpen} className="space-y-4">
                {editingBook ? (
                  <div className="grid gap-x-4 gap-y-4 min-[420px]:grid-cols-2">
                    <Field label="Year">
                      <Input aria-label="Publication year" type="number" className={NUMBER_INPUT_STYLE} value={form.year_published ?? ""} onChange={(e) => set("year_published", e.target.value ? +e.target.value : null)} />
                    </Field>
                    <Field label="Type">
                      <Select value={form.item_type ?? "none"} onValueChange={(value) => set("item_type", value === "none" ? null : value as ItemType)}>
                        <SelectTrigger aria-label="Reading item type"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Unspecified</SelectItem>
                          {ITEM_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field label="Format">
                      <Select value={form.format ?? "none"} onValueChange={(v) => set("format", v === "none" ? null : v as Format)}>
                        <SelectTrigger aria-label="Book format">
                          <SelectValue placeholder="—" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          {(["Physical", "eBook", "Audiobook"] as Format[]).map((f) => (
                            <SelectItem key={f} value={f}>{f}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field label="ISBN">
                      <Input aria-label="ISBN" value={form.isbn ?? ""} onChange={(e) => set("isbn", e.target.value || null)} />
                    </Field>

                    <Field label="Edition / Translation" wide>
                      <Input aria-label="Edition or translation" value={form.edition ?? ""} onChange={(e) => set("edition", e.target.value || null)} />
                    </Field>

                    <Field label="Source URL" wide>
                      <Input type="url" aria-label="Source URL" value={form.source_url ?? ""} onChange={(e) => set("source_url", e.target.value || null)} />
                    </Field>

                    <Field label="Goodreads URL" wide>
                      <Input aria-label="Goodreads URL" value={form.goodreads_url ?? ""} onChange={(e) => set("goodreads_url", e.target.value || null)} />
                    </Field>
                  </div>
                ) : (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm leading-5 tabular-nums sm:grid-cols-3">
                    <BookDetail label="Type" value={book.item_type} />
                    <BookDetail label="Source" value={book.source_url && /^https?:\/\//i.test(book.source_url) && (
                      <a href={book.source_url} target="_blank" rel="noreferrer" className="underline underline-offset-2">Open source</a>
                    )} />
                    <BookDetail label="Year" value={book.year_published} />
                    <BookDetail label="ISBN" value={book.isbn} />
                    <BookDetail label="Edition / Translation" value={book.edition} />
                    <BookDetail label="Started" value={book.date_started} />
                    <BookDetail label="Finished" value={book.date_finished} />
                    <BookDetail label="Goodreads" value={book.goodreads_url && /^https?:\/\//i.test(book.goodreads_url) && (
                      <a href={book.goodreads_url} target="_blank" rel="noreferrer" className="underline underline-offset-2">View on Goodreads</a>
                    )} />
                  </dl>
                )}

                {(editingBook || ebookFormats.length > 0) && (
                  <div className="border-t pt-4">
                    <Field label="eBook File">
                      {ebookFormats.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {ebookFormats.map((fmt) => (
                            editingBook && deletingFormat === fmt ? (
                              <div key={fmt} className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border border-[hsl(var(--destructive))]">
                                <span className="text-[hsl(var(--destructive))]">Delete {fmt}?</span>
                                <button
                                  className="text-[hsl(var(--destructive))] font-medium hover:underline"
                                  disabled={removingFormat || uploading}
                                  onClick={() => handleDeleteFormat(fmt)}
                                >{removingFormat ? "Removing…" : "Yes"}</button>
                                <button
                                  className="text-[hsl(var(--muted-foreground))] hover:underline"
                                  disabled={removingFormat}
                                  onClick={() => setDeletingFormat(null)}
                                >No</button>
                              </div>
                            ) : (
                              <div key={fmt} className="inline-flex items-center rounded-md border overflow-hidden">
                                <a
                                  href={internal.includes(fmt) ? getStoredEbookUrl(book.id, fmt) : getCalibreDownloadUrl(book.calibre_id!, fmt)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium hover:bg-[hsl(var(--muted))] transition-colors"
                                >
                                  <Download size={14} />
                                  {fmt} {book.file_sync?.[fmt] && <span role="img" aria-label={`Calibre sync ${book.file_sync[fmt]}`} title={book.file_sync[fmt]}>{({pending:"◷", success:"✓", failed:"!"} as Record<string,string>)[book.file_sync[fmt]]}</span>}
                                </a>
                                {editingBook && <button
                                  onClick={() => setDeletingFormat(fmt)}
                                  className="px-1.5 py-1.5 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--destructive))] hover:bg-[hsl(var(--muted))] transition-colors border-l"
                                  title={`Delete ${fmt}`}
                                >
                                  <X size={12} />
                                </button>}
                              </div>
                            )
                          ))}
                          {editingBook && (
                            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => fileInputRef.current?.click()} disabled={uploading || removingFormat}>
                              <Upload size={14} />
                              {uploading ? "Uploading…" : "Add format"}
                            </Button>
                          )}
                        </div>
                      ) : editingBook ? (
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="gap-1"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploading || removingFormat}
                          >
                            <Upload size={14} />
                            {uploading ? "Uploading..." : "Upload eBook"}
                          </Button>
                          <span className="text-xs text-[hsl(var(--muted-foreground))]">
                            EPUB, PDF, MOBI, AZW3, CBZ, CBR, FB2
                          </span>
                        </div>
                      ) : null}
                      {editingBook && (
                        <p className="text-xs text-[hsl(var(--muted-foreground))]">File changes take effect immediately.</p>
                      )}
                      {builtinStorage && book.stored_ebook && <SendToKOReader bookId={book.id} />}
                      {uploadError && (
                        <p role="alert" className="text-xs text-[hsl(var(--destructive))] mt-1">{uploadError}</p>
                      )}
                    </Field>
                  </div>
                )}
                {editingBook && (confirmDelete ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-destructive">
                      {!builtinStorage && book.ebook_library_available && book.calibre_id ? "Remove from library + Calibre?" : "Delete this book?"}
                    </span>
                    <Button variant="destructive" size="sm" onClick={handleDelete} disabled={saving || uploading || removingFormat}>Yes</Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>No</Button>
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete book"
                    onClick={() => setConfirmDelete(true)}
                    className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--destructive))]"
                  >
                    <Trash2 size={18} />
                  </Button>
                ))}
              </div>
            </section>
          </fieldset>

          <fieldset disabled={saving} className="min-w-0 space-y-5 px-4 pt-3 pb-6 sm:space-y-6 sm:px-6 sm:pb-8">
            <BookLabelPicker compact={!editingBook} kind="list" selected={form.lists} onChange={(value) => set("lists", value)} />

            <BookHighlights key={`highlights-${book.id}`} bookId={book.id} title={book.title} author={book.author} />

            <SimilarBooks key={`similar-${book.id}`} bookId={book.id} onImported={onImported} />
          </fieldset>
        </div>

        {(editingBook || hasChanges || saving || saveError) && <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <div className="min-w-0">
            {saveError && <p role="alert" className="text-sm text-[hsl(var(--destructive))]">{saveError}</p>}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="ghost" onClick={cancelBookEdit} disabled={saving || uploading || removingFormat || syncBusy}>
              {hasChanges ? "Discard changes" : "Cancel edit"}
            </Button>
            <Button onClick={() => save()} disabled={saving || authorMatch.pending || !hasChanges || uploading || removingFormat || syncBusy} className="gap-1.5">
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>}
        {authorPrompt && <AuthorReviewDialog review={authorMatch} onClose={() => setAuthorPrompt(null)} onChoose={(preferred) => {
          setAuthorPrompt(null);
          if (authorPrompt.action === "bulk") {
            authorMatch.choose(preferred);
            setReviewingAuthors((preferred ?? form.author) !== book.author);
          } else {
            save(authorPrompt.status, undefined, preferred);
          }
        }} />}
      </Content>
    </Sheet>
  );
}

function BookDetail({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === "" || value === false) return null;
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 space-y-1.5${wide ? " col-span-full" : ""}`}>
      <Label className="block leading-4">{label}</Label>
      {children}
    </div>
  );
}
