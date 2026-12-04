"use client";

import { applyBookChange, publishBookChange, useBookChanges } from "@/lib/bookChanges";
import { createList, deleteList, getBooks, getLists, renameList } from "@/lib/api";
import { Book, ListItem } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import BookCover from "@/components/BookCover";
import BookModal from "@/components/BookModal";
import BookProgress from "@/components/BookProgress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";

export default function ListsPage() {
  const [lists, setLists] = useState<ListItem[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<ListItem | null>(null);
  const [editName, setEditName] = useState("");
  const [error, setError] = useState("");
  const [editError, setEditError] = useState("");
  const [deleting, setDeleting] = useState<ListItem | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [busy, setBusy] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const newListInput = useRef<HTMLInputElement>(null);
  const bookTrigger = useRef<{ button: HTMLButtonElement; listId: number } | null>(null);

  useBookChanges((change) => setBooks((current) => applyBookChange(current, change)));

  useEffect(() => {
    Promise.all([getLists(), getBooks()])
      .then(([l, b]) => { setLists(l); setBooks(b.books); setLoading(false); })
      .catch(() => setError("Could not load lists.")).finally(() => setLoading(false));
  }, []);

  async function addList() {
    if (!newName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const list = await createList(newName);
      setLists((current) => [...current, list]);
      setNewName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the list.");
    } finally {
      setBusy(false);
    }
  }

  async function saveName() {
    if (!editing || !editName.trim() || busy) return;
    setBusy(true);
    setEditError("");
    try {
      const updated = await renameList(editing.id, editName);
      setLists((current) => current.map((list) => list.id === updated.id ? updated : list));
      setBooks((current) => current.map((book) => book.lists.includes(editing.name)
        ? { ...book, lists: book.lists.map((name) => name === editing.name ? updated.name : name) }
        : book));
      setEditing(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Could not rename the list.");
    } finally {
      setBusy(false);
    }
  }

  async function removeList() {
    if (!deleting || busy) return;
    const list = deleting;
    setBusy(true);
    setDeleteError("");
    try {
      await deleteList(list.id);
      setLists((current) => current.filter((item) => item.id !== list.id));
      setBooks((current) => current.map((book) => book.lists.includes(list.name)
        ? { ...book, lists: book.lists.filter((name) => name !== list.name) }
        : book));
      setDeleting(null);
    } catch {
      setDeleteError("Could not delete this list. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const booksForList = (name: string) => books.filter((b) => b.lists.includes(name));
  const deletingCount = deleting ? booksForList(deleting.name).length : 0;
  const selectedBook = books.find((book) => book.id === selectedBookId);

  function restoreBookFocus() {
    const origin = bookTrigger.current;
    const target = origin?.button.isConnected
      ? origin.button
      : origin ? document.querySelector<HTMLButtonElement>(`[data-list-trigger="${origin.listId}"]`) : null;
    (target ?? newListInput.current)?.focus({ preventScroll: true });
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 bg-[hsl(var(--background))]">
        <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Lists</h1>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {loading ? (
          <div className="w-full space-y-4">
            <div className="flex gap-2">
              <Skeleton className="h-10 flex-1" />
              <Skeleton className="h-10 w-24" />
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-xl border p-4 space-y-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-48" />
              </div>
            ))}
          </div>
        ) : (
        <div className="w-full space-y-4">
          {/* Create new list */}
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void addList(); }}>
            <Input
              ref={newListInput}
              className="flex-1"
              aria-label="New list name"
              placeholder="New list name…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Button type="submit" disabled={busy || !newName.trim()} className="gap-1">
              <Plus size={16} /> Create
            </Button>
          </form>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          {lists.length === 0 && (
            <p className="text-[hsl(var(--muted-foreground))] text-sm text-center py-8">No lists yet. Create one above.</p>
          )}

          <Accordion type="multiple" className="mt-6 border-t">
            {[...lists].sort((a, b) => a.name.localeCompare(b.name)).map((list) => {
              const listBooks = booksForList(list.name);
              return (
                <AccordionItem
                  key={list.id}
                  value={String(list.id)}
                  className="border-b"
                >
                  <div className="flex items-center gap-1 pr-2 [&>h2]:min-w-0 [&>h2]:flex-1">
                    <AccordionTrigger data-list-trigger={list.id} heading="h2" className="min-w-0 gap-2 px-4 py-3 text-left hover:no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] text-xl font-semibold">{list.name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{listBooks.length}</span>
                    </AccordionTrigger>
                    <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 md:size-9" disabled={busy} aria-label={`Rename ${list.name}`}
                      onClick={() => {
                        setEditName(list.name);
                        setEditError("");
                        setEditing(list);
                      }}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 md:size-9" disabled={busy} aria-label={`Delete ${list.name}`}
                      onClick={(event) => {
                        deleteTrigger.current = event.currentTarget;
                        setDeleteError("");
                        setDeleting(list);
                      }}>
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                  <AccordionContent className="pb-0">
                    <div className="border-t divide-y divide-border">
                      {listBooks.length === 0 ? (
                        <p className="px-4 py-3 text-sm text-[hsl(var(--muted-foreground))]">No books in this list yet.</p>
                      ) : (
                        listBooks.map((book) => (
                          <div key={book.id} className="flex items-center gap-2 px-4 py-3">
                            <BookCover url={book.cover_url} calibreCoverUrl={book.calibre_cover_url} title={book.title} author={book.author} size="sm" />
                            <div className="min-w-0 flex-1">
                              <button type="button" className="block min-h-8 max-w-full rounded-sm text-left underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                onClick={(event) => {
                                  bookTrigger.current = { button: event.currentTarget, listId: list.id };
                                  setSelectedBookId(book.id);
                                }}>
                                <span className="line-clamp-2 [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] text-lg font-semibold leading-tight">{book.title}</span>
                              </button>
                              {book.author && <p className="mt-1 line-clamp-2 break-words text-[13px] leading-snug text-muted-foreground">{book.author}</p>}
                              <BookProgress book={book} showEmptyTrack />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        </div>
        )}
      </div>
      {selectedBook && (
        <BookModal key={selectedBook.id} book={selectedBook}
          onClose={() => setSelectedBookId(null)}
          restoreFocus={restoreBookFocus}
          onUpdated={(book, relatedBookIds) => publishBookChange({ book, relatedBookIds })}
          onImported={(book) => publishBookChange({ book })}
          onDeleted={(deletedId) => publishBookChange({ deletedId })}
        />
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open && !busy) setEditing(null); }}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm">
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>Rename list</DialogTitle>
            <DialogDescription>Choose a unique name for this list.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
            <div className="space-y-2">
              <Label htmlFor="list-name">List name</Label>
              <Input id="list-name" value={editName} disabled={busy}
                onChange={(event) => { setEditName(event.target.value); setEditError(""); }} />
              {editError && <p role="alert" className="text-sm text-destructive">{editError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || !editName.trim() || editName.trim() === editing?.name}>Rename</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open && !busy) setDeleting(null); }}>
        <DialogContent
          className="w-[calc(100%-2rem)] max-w-sm"
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelDelete.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = deleteTrigger.current;
            if (trigger?.isConnected) trigger.focus();
            else newListInput.current?.focus();
          }}
        >
          <DialogHeader className="text-left">
            <DialogTitle className="break-words">Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>
              {deletingCount === 1
                ? "This removes 1 book from this list. It stays in your library and its other lists."
                : `This removes ${deletingCount} books from this list. They stay in your library and their other lists.`}
            </DialogDescription>
          </DialogHeader>
          {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button ref={cancelDelete} type="button" variant="outline" disabled={busy} onClick={() => setDeleting(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void removeList()}>
              {busy ? "Deleting…" : "Delete list"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
