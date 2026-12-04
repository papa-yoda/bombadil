"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getCalibreImportCandidates, importCalibre } from "@/lib/api";

export default function CalibreBulkImport() {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" className="min-h-11" onClick={() => setNotice("")}>Import all</Button>
        </DialogTrigger>
        {open && <ImportSelection onQueued={count => {
          setNotice(count ? `${count} ${count === 1 ? "book" : "books"} queued. View progress in Sync status.` : "The selected books have already been queued or imported.");
          setOpen(false);
        }} onCancel={() => setOpen(false)} />}
      </Dialog>
      {notice && <p role="status" className="basis-full text-sm text-muted-foreground">{notice}</p>}
    </>
  );
}

function ImportSelection({ onQueued, onCancel }: { onQueued: (count: number) => void; onCancel: () => void }) {
  const [books, setBooks] = useState<Awaited<ReturnType<typeof getCalibreImportCandidates>> | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getCalibreImportCandidates().then(rows => {
      if (active) setBooks(rows);
    }).catch(error => {
      if (active) setError(error.message);
    });
    return () => { active = false; };
  }, []);

  const visible = books?.filter(book => [book.title, book.author].some(
    term => term?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )) ?? [];
  const allSelected = visible.length > 0 && visible.every(book => selected.has(book.id));

  function select(ids: number[], checked: boolean) {
    setSelected(current => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await importCalibre([...selected]);
      onQueued(result.queued);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not queue the selected books.");
      setBusy(false);
    }
  }

  return (
    <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-lg"
      onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
      onInteractOutside={event => { if (busy) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>Import from Calibre</DialogTitle>
        <DialogDescription>Choose books to copy from your Calibre library.</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!books && !error && <p role="status" className="text-sm text-muted-foreground">Loading Calibre books…</p>}
      {books?.length === 0 && <p className="text-sm text-muted-foreground">No books available to import.</p>}
      {!!books?.length && <>
        <Input type="search" aria-label="Search by title or author" placeholder="Search by title or author"
          value={query} onChange={event => setQuery(event.target.value)} disabled={busy} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-muted-foreground">{selected.size} selected</p>
          <Button size="sm" variant="outline" disabled={busy || !visible.length}
            onClick={() => select(visible.map(book => book.id), !allSelected)}>
            {allSelected ? "Clear shown" : query.trim() ? "Select matching" : "Select all"}
          </Button>
        </div>
        <ul aria-label="Books available to import" className="min-h-0 divide-y overflow-y-auto rounded-md border">
          {!visible.length && <li className="p-3 text-sm text-muted-foreground">No matching books.</li>}
          {visible.map(book => (
            <li key={book.id}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 p-3 text-sm hover:bg-muted">
                <input type="checkbox" className="mt-1 accent-primary" checked={selected.has(book.id)}
                  disabled={busy} onChange={event => select([book.id], event.target.checked)} />
                <span className="min-w-0 wrap-anywhere">
                  <span className="block font-medium">{book.title}</span>
                  {book.author && <span className="text-muted-foreground">{book.author}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button disabled={busy || !selected.size} onClick={() => void submit()}>
          {busy ? "Queuing…" : "Import selected"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
