"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import BookModal from "@/components/BookModal";
import { publishBookChange } from "@/lib/bookChanges";
import { Input } from "@/components/ui/input";
import { getBooks, getLists } from "@/lib/api";
import type { Book } from "@/lib/types";

export default function GlobalBookSearch({ className }: { className?: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Book | null>(null);
  const [listNames, setListNames] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; books: Book[]; error?: boolean } | null>(null);
  const term = query.trim();
  const expanded = open && Boolean(term);
  const current = result?.query === term ? result : null;
  const books = current?.books ?? [];

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getBooks({ search: term, limit: 8 }, controller.signal).then(({ books }) => {
        if (!controller.signal.aborted) setResult({ query: term, books });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ query: term, books: [], error: true });
      });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [expanded, term]);

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function openBook(book: Book) {
    setSelected(book);
    setQuery("");
    setResult(null);
    close();
    void getLists().then((lists) => setListNames(lists.map(({ name }) => name))).catch(() => {});
  }

  return (
    <>
      <div className={className} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input ref={input} className="w-full bg-background pl-9" role="combobox" type="text" autoComplete="off"
            aria-label="Search books" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-results`}
            aria-activedescendant={expanded && books[active] ? `${id}-book-${books[active].id}` : undefined}
            placeholder="Search books…" value={query} onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(-1);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!term) return;
                event.preventDefault();
                setOpen(true);
                if (books.length) {
                  const next = event.key === "ArrowDown" ? (active + 1) % books.length
                    : active <= 0 ? books.length - 1 : active - 1;
                  setActive(next);
                  document.getElementById(`${id}-book-${books[next].id}`)?.scrollIntoView({ block: "nearest" });
                }
              } else if (event.key === "Enter" && expanded && books.length) {
                event.preventDefault();
                openBook(books[active] ?? books[0]);
              }
            }} />
          <div hidden={!expanded} className="absolute inset-x-0 top-full z-50 mt-2 max-h-[50dvh] overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg">
            <ul id={`${id}-results`} role="listbox" aria-label="Matching books">
              {books.map((book, index) => (
                <li key={book.id} role="presentation">
                  <button type="button" id={`${id}-book-${book.id}`} role="option"
                    tabIndex={-1} aria-selected={index === active}
                    className="block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                    onMouseEnter={() => setActive(index)} onClick={() => openBook(book)}>
                    <span className="block break-words font-medium">{book.title}</span>
                    <span className="block break-words text-xs text-muted-foreground">
                      {[book.author, book.status].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {books.length === 0 && (
              <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                {!current ? "Searching…" : current.error ? "Could not search books." : "No matching books."}
              </p>
            )}
          </div>
        </div>
      </div>
      {selected && (
        <BookModal key={selected.id} book={selected} lists={listNames} presentation="dialog"
          onClose={() => setSelected(null)} restoreFocus={() => input.current?.focus()}
          onUpdated={(book) => { setSelected(book); publishBookChange({ book }); }}
          onImported={(book) => publishBookChange({ book })}
          onDeleted={(deletedId) => publishBookChange({ deletedId })}
        />
      )}
    </>
  );
}
