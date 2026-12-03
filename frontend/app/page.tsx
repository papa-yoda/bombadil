"use client";

import { applyBookChange, useBookChanges } from "@/lib/bookChanges";
import AddBookModal from "@/components/AddBookModal";
import BookModal from "@/components/BookModal";
import KanbanBoard from "@/components/KanbanBoard";
import { Button } from "@/components/ui/button";
import { getBook, getBooks, updateBookStatus } from "@/lib/api";
import { Book } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Check, Plus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

const homeGrid = "mx-auto grid w-full max-w-7xl items-start gap-x-6 gap-y-5 md:grid-cols-2 lg:gap-y-8";

function OpenSearchResult({ books, onSelect }: { books: Book[]; onSelect: (book: Book | null) => void }) {
  const id = useSearchParams().get("book");
  const previous = useRef<string | null>(null);

  useEffect(() => {
    const wasOpen = previous.current !== null;
    previous.current = id;
    if (!id) {
      if (wasOpen) onSelect(null);
      return;
    }
    const book = books.find((item) => String(item.id) === id);
    if (book) {
      onSelect(book);
      return;
    }
    const bookId = Number(id);
    if (!Number.isSafeInteger(bookId) || bookId <= 0) return;
    let current = true;
    void getBook(bookId).then((result) => { if (current) onSelect(result); }).catch(() => {});
    return () => { current = false; };
  }, [books, id, onSelect]);
  return null;
}

export default function HomePage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addedBookId, setAddedBookId] = useState<number | null>(null);
  const [toastClosing, setToastClosing] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [queueErrorId, setQueueErrorId] = useState<number | null>(null);
  const addedBook = books.find((book) => book.id === addedBookId);

  useBookChanges((change) => setBooks((current) => applyBookChange(current, change)));

  useEffect(() => {
    if (addedBookId === null || (queueing && !toastClosing)) return;
    const timeout = toastClosing
      ? window.setTimeout(() => setAddedBookId(null), 120)
      : window.setTimeout(() => setToastClosing(true), 5000);
    return () => window.clearTimeout(timeout);
  }, [addedBookId, queueing, toastClosing]);

  useEffect(() => {
    getBooks()
      .then((b) => {
        setBooks(b.books);
        setLoading(false);
      })
      .catch((err) => {
        setError(`Could not connect to the API at ${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"}. Is the backend running?\n\n${err.message}`);
        setLoading(false);
      });
  }, []);

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 180);

  const boardBooks = books.filter((b) => {
    if (b.status === "Finished") {
      return b.date_finished ? new Date(b.date_finished) >= cutoff : false;
    }
    return b.status === "Up Next" || b.status === "Reading" || b.status === "Paused";
  });

  function closeBook() {
    const url = new URL(window.location.href);
    if (url.searchParams.has("book")) {
      url.searchParams.delete("book");
      window.history.replaceState(null, "", url);
    }
    setSelectedBook(null);
  }

  async function queueAddedBook(book: Book) {
    setQueueing(true);
    setQueueErrorId(null);
    try {
      const updated = await updateBookStatus(book.id, "Up Next");
      setBooks((current) => applyBookChange(current, { book: updated }));
    } catch {
      setQueueErrorId(book.id);
    } finally {
      setQueueing(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 bg-[hsl(var(--background))]">
          <Skeleton className="h-9 w-20 lg:h-11" />
          <Skeleton className="h-8 flex-1" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="flex-1 overflow-auto p-4 md:p-6">
          <div className={homeGrid}>
            {[0, 1, 2, 3].map((col) => (
              <div key={col} className="rounded-xl border bg-[hsl(var(--muted))]/30 p-3 space-y-2">
                <Skeleton className="h-5 w-20 mb-3" />
                <Skeleton className="h-24 w-full rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="max-w-lg flex flex-col items-start gap-3 rounded-lg border border-[hsl(var(--destructive))] bg-[hsl(var(--destructive))]/10 p-6">
          <p className="font-semibold text-[hsl(var(--destructive))]">Backend not reachable</p>
          <pre className="text-xs whitespace-pre-wrap text-left bg-black/10 rounded p-3 w-full">{error}</pre>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Retry</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Suspense>
        <OpenSearchResult books={books} onSelect={setSelectedBook} />
      </Suspense>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 md:px-6 md:py-4">
        <h1 className="font-[family-name:var(--font-serif)] text-4xl font-semibold leading-none tracking-tight lg:text-[2.75rem]">Home</h1>
        <Button size="sm" onClick={() => setAddOpen(true)} className="gap-1">
          <Plus size={16} /> Add item
        </Button>
      </div>

      <div
        className={addedBook ? "book-added-toast fixed inset-x-4 top-28 z-45 rounded-xl bg-green-100 p-3 pr-11 text-green-950 shadow-lg sm:left-auto sm:w-96 md:right-6 md:top-16 [.dark_&]:bg-green-900 [.dark_&]:text-green-50" : "sr-only"}
        data-closing={toastClosing}
      >
        <div role="status" className="flex items-start gap-2 text-sm">
          {addedBook && (
            <>
              <Check aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
              <p className="min-w-0 break-words">
                <strong className="font-semibold">{addedBook.title}</strong> added to {addedBook.status === "TBR" ? "Backlog" : addedBook.status}.
              </p>
            </>
          )}
        </div>
        {addedBook && (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" className="hover:bg-green-200 hover:text-current [.dark_&]:hover:bg-green-800 [.dark_&]:hover:text-current" onClick={() => setSelectedBook(addedBook)}>View book</Button>
              {addedBook.status === "TBR" && (
                <Button size="sm" variant="ghost" className="bg-green-800 text-white hover:bg-green-950 hover:text-white [.dark_&]:bg-green-100 [.dark_&]:text-green-950 [.dark_&]:hover:bg-green-200 [.dark_&]:hover:text-green-950" disabled={queueing} onClick={() => void queueAddedBook(addedBook)}>
                  {queueing ? "Adding…" : "Add to Up Next"}
                </Button>
              )}
            </div>
            <Button size="icon" variant="ghost" aria-label="Dismiss confirmation" className="absolute right-1.5 top-1.5 size-8 hover:bg-green-200 hover:text-current [.dark_&]:hover:bg-green-800 [.dark_&]:hover:text-current" onClick={() => setToastClosing(true)}>
              <X size={16} />
            </Button>
            {addedBook.id === queueErrorId && (
              <p role="alert" className="mt-2 text-sm">Could not add this book to Up Next. Try again.</p>
            )}
          </>
        )}
      </div>
      <div className="flex-1 overflow-auto p-4 md:p-6">
        <KanbanBoard gridClassName={homeGrid}
          books={boardBooks}
          onBooksChange={setBooks}
          reorderEnabled
          onBookClick={setSelectedBook}
        />
      </div>

      {selectedBook && (
        <BookModal
          book={selectedBook}
          onClose={closeBook}
          onUpdated={(updated, relatedBookIds) => {
            setBooks((bs) => applyBookChange(bs, { book: updated, relatedBookIds }));
            setSelectedBook((current) => current?.id === updated.id ? updated : current);
          }}
          onImported={(imported) => {
            setBooks((current) => current.some((book) => book.id === imported.id) ? current : [...current, imported]);
          }}
          onDeleted={(id) => {
            setBooks((bs) => bs.filter((b) => b.id !== id));
            closeBook();
          }}
        />
      )}

      {addOpen && (
        <AddBookModal
          onClose={() => setAddOpen(false)}
          onAdded={(book) => {
            setBooks((current) => applyBookChange(current, { book }));
            setToastClosing(false);
            setAddedBookId(book.id);
            setAddOpen(false);
          }}
        />
      )}
    </div>
  );
}
