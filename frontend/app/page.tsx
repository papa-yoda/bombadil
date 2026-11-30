"use client";

import { applyBookChange, useBookChanges } from "@/lib/bookChanges";
import AddBookModal from "@/components/AddBookModal";
import BookModal from "@/components/BookModal";
import KanbanBoard from "@/components/KanbanBoard";
import { Button } from "@/components/ui/button";
import { getBook, getBooks, getLists } from "@/lib/api";
import { Book, ListItem } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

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
  const [lists, setLists] = useState<ListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  useBookChanges((change) => setBooks((current) => applyBookChange(current, change)));

  useEffect(() => {
    Promise.all([getBooks(), getLists()])
      .then(([b, l]) => {
        setBooks(b.books);
        setLists(l);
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

  const listNames = lists.map((l) => l.name);

  if (loading) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 md:px-6 md:py-4 border-b flex-shrink-0 bg-[hsl(var(--background))]">
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-8 flex-1" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="flex-1 overflow-auto p-6">
          <div className="flex gap-4">
            {[0, 1, 2, 3].map((col) => (
              <div key={col} className="min-w-[260px] max-w-[280px] flex-shrink-0 rounded-xl border bg-[hsl(var(--muted))]/30 p-3 space-y-2">
                <Skeleton className="h-5 w-20 mb-3" />
                {[0, 1, 2].map((card) => (
                  <Skeleton key={card} className="h-20 w-full rounded-lg" />
                ))}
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
        <h1 className="text-2xl font-bold font-[family-name:var(--font-serif)]">Home</h1>
        <Button size="sm" onClick={() => setAddOpen(true)} className="gap-1">
          <Plus size={16} /> Add item
        </Button>
      </div>

      {/* Kanban */}
      <div className="flex-1 overflow-auto p-4 md:p-6">
        <KanbanBoard
          books={boardBooks}
          onBooksChange={setBooks}
          reorderEnabled
          onBookClick={setSelectedBook}
        />
      </div>

      {selectedBook && (
        <BookModal
          book={selectedBook}
          lists={listNames}
          onClose={closeBook}
          onUpdated={(updated) => {
            setBooks((bs) => bs.map((b) => (b.id === updated.id ? updated : b)));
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
          lists={listNames}
          onClose={() => setAddOpen(false)}
          onAdded={(book) => {
            setBooks((bs) => [...bs, book]);
            setAddOpen(false);
          }}
        />
      )}
    </div>
  );
}
