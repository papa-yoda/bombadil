"use client";

import { useBookChanges } from "@/lib/bookChanges";
import { progressPercentage } from "@/lib/readingProgress";
import { useInbox } from "@/components/layout/InboxStatus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { retryCalibreIssues, type CalibreRetry, addSyncItem, getBooks, getInbox, KoSyncDocument, linkDocument, reindexHashes, setSyncDismissal, updateBookStatus } from "@/lib/api";
import { Book } from "@/lib/types";
import { useCallback, useEffect, useState } from "react";

export default function InboxPage() {
  const { documents, calibre, refresh: refreshInbox, markRead } = useInbox();
  const [dismissed, setDismissed] = useState<KoSyncDocument[]>([]);
  const [showDismissed, setShowDismissed] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [, archived, library] = await Promise.all([refreshInbox(), getInbox(true), getBooks()]);
    setDismissed(archived);
    setBooks(library.books);
  }, [refreshInbox]);

  const refreshPage = useCallback(() => {
    void refresh().catch(() => setError("Could not load the Inbox."));
  }, [refresh]);

  useBookChanges(refreshPage);
  useEffect(refreshPage, [refreshPage]);

  useEffect(() => {
    if (documents && !showDismissed && document.visibilityState === "visible") markRead(documents);
  }, [documents, markRead, showDismissed]);

  const [retrying, setRetrying] = useState(false);
  const [retryNotice, setRetryNotice] = useState("");
  async function retryCalibre(target: CalibreRetry) {
    setRetrying(true);
    setError(null);
    setRetryNotice("");
    try {
      const result = await retryCalibreIssues(target);
      setRetryNotice(result.queued ? "Calibre retry queued." : "This sync no longer needs a retry.");
      await refreshInbox();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not retry Calibre sync.");
    } finally {
      setRetrying(false);
    }
  }

  const visible = showDismissed ? dismissed : documents;

  const match = async () => {
    setBusy(true);
    setError(null);
    try {
      await reindexHashes();
      await refresh();
    } catch {
      setError("Could not match existing syncs.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl space-y-5 p-4 md:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Inbox</h1>
            <p className="mt-1 text-sm text-muted-foreground">Review reading activity and sync issues.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" aria-pressed={showDismissed} onClick={() => setShowDismissed((current) => !current)}>
              {showDismissed ? "Back to Inbox" : "Show dismissed"}
            </Button>
            {!showDismissed && (
              <Button size="sm" variant="outline" disabled={busy} onClick={match}>
                {busy ? "Matching…" : "Match existing syncs"}
              </Button>
            )}
          </div>
        </header>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {documents === null && !error && <p role="status" className="text-sm text-muted-foreground">Loading syncs…</p>}
        {!showDismissed && retryNotice && <p role="status" className="text-sm text-muted-foreground">{retryNotice}</p>}
        {!showDismissed && calibre.length > 0 && (
          <section aria-labelledby="calibre-inbox-heading" className="space-y-2">
            <h2 id="calibre-inbox-heading" className="text-sm font-semibold">Calibre sync failures</h2>
            <ul className="divide-y rounded-lg border">
              {calibre.map(issue => (
                <li key={issue.key} className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
                  <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
                    <p className="font-medium">{issue.title}</p>
                    {issue.detail && <p className="text-muted-foreground">{issue.detail}</p>}
                  </div>
                  <Button variant="outline" size="sm" disabled={retrying} aria-label={`Retry ${issue.title}`}
                    onClick={() => void retryCalibre(issue.target)}>Retry</Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {documents && visible?.length === 0 && (showDismissed || !calibre.length) && (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            {showDismissed ? "No dismissed syncs." : "No syncs need review."}
          </p>
        )}
        <div className="space-y-3">
          {visible?.map((doc) => (
            <InboxItem key={doc.document} doc={doc} books={books} refresh={refresh} disabled={busy} dismissed={showDismissed} />
          ))}
        </div>
      </div>
    </div>
  );
}

function InboxItem({ doc, books, refresh, disabled, dismissed }: {
  doc: KoSyncDocument;
  books: Book[];
  refresh: () => Promise<void>;
  disabled: boolean;
  dismissed: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState(doc.title ?? doc.filename?.replace(/\.[^.]+$/, "") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this sync.");
    } finally {
      setBusy(false);
    }
  };

  const linkedId = doc.book_id;
  const actionsDisabled = disabled || busy;
  const queryText = query.trim().toLowerCase();
  const matchingBooks = books.filter((book) => `${book.title} ${book.author ?? ""}`.toLowerCase().includes(queryText));

  return (
    <article className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="break-words text-base font-semibold">
          {doc.book_title || doc.title || doc.filename || `Unknown document (${doc.document.slice(0, 12)}…)`}
        </h2>
        {doc.filename && (doc.title || doc.book_title) && <p className="break-words text-sm text-muted-foreground">{doc.filename}</p>}
        <p className="text-sm text-muted-foreground">
          {[
            doc.book_status,
            doc.device,
            doc.percentage != null && `${progressPercentage(doc.percentage)}% synced`,
            doc.updated_at && new Date(doc.updated_at.endsWith("Z") ? doc.updated_at : `${doc.updated_at}Z`).toLocaleString(),
          ].filter(Boolean).join(" · ") || "No progress synced"}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={actionsDisabled}
        onClick={() => run(() => setSyncDismissal(doc.document, !dismissed))}
      >
        {dismissed ? "Restore" : "Dismiss"}
      </Button>
      </div>
      {dismissed ? null : linkedId != null ? (
        <Button size="sm" disabled={actionsDisabled} onClick={() => run(() => updateBookStatus(linkedId, "Finished"))}>Mark finished</Button>
      ) : adding ? (
        <div className="space-y-2">
          <Input aria-label="New item title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={actionsDisabled || !title.trim()} onClick={() => run(() => addSyncItem(doc.document, title.trim(), "Reading"))}>Add as reading</Button>
            {doc.meets_completion_threshold && (
              <Button size="sm" variant="outline" disabled={actionsDisabled || !title.trim()} onClick={() => run(() => addSyncItem(doc.document, title.trim(), "Finished"))}>Add as finished</Button>
            )}
            <Button size="sm" variant="ghost" disabled={actionsDisabled} onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Input aria-label="Find an existing item" placeholder="Find an existing item…" value={query} onChange={(e) => {
            setQuery(e.target.value);
            setSelected("");
          }} />
          <select aria-label="Reading item to link" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">{matchingBooks.length ? "Choose a reading item" : "No matching items"}</option>
            {matchingBooks.map((book) => <option key={book.id} value={book.id}>{book.title}{book.author ? ` · ${book.author}` : ""}</option>)}
          </select>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={actionsDisabled || !selected} onClick={() => run(() => linkDocument(doc.document, Number(selected)))}>Link to item</Button>
            <Button size="sm" variant="outline" disabled={actionsDisabled} onClick={() => setAdding(true)}>Add as new item</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </article>
  );
}
