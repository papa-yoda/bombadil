"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import AddBookModal from "@/components/AddBookModal";
import BookModal from "@/components/BookModal";
import { publishBookChange } from "@/lib/bookChanges";
import { Input } from "@/components/ui/input";
import { getAiIntegrationStatus, getBooks } from "@/lib/api";
import type { Book } from "@/lib/types";

export default function GlobalBookSearch({ className }: { className?: string }) {
  const [mode, setMode] = useState<"search" | "catalog" | "ai" | "manual" | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const mobile = useRef<HTMLButtonElement>(null);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Book | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [result, setResult] = useState<{ query: string; books: Book[]; error?: boolean } | null>(null);
  const term = query.trim();
  const expanded = open && mode === null;
  const current = result?.query === term ? result : null;
  const books = current?.books ?? [];

  useEffect(() => {
    if (!expanded || !term) return;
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
    setActive(null);
  }

  function openBook(book: Book) {
    setSelected(book);
    setQuery("");
    setResult(null);
    close();
  }

  const actions = [
    ...(term ? [{ mode: "catalog" as const, label: "Search all sources" }] : []),
    ...(term && aiEnabled ? [{ mode: "ai" as const, label: "Ask AI" }] : []),
    { mode: "manual" as const, label: "Add manually" },
  ];
  const options = [...books.map(book => ({ id: `book-${book.id}`, run: () => openBook(book) })),
    ...actions.map(action => ({ id: action.mode, run: () => { close(); setMode(action.mode); } }))];

  const activeIndex = options.findIndex(option => option.id === active);

  useEffect(() => {
    if (open) void getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => {});
  }, [open]);

  useEffect(() => {
    function focusSearch() {
      if (mobile.current?.getClientRects().length) mobile.current.click();
      else input.current?.focus();
    }
    window.addEventListener("find-or-add-book", focusSearch);
    return () => window.removeEventListener("find-or-add-book", focusSearch);
  }, []);

  function restoreFocus() {
    const trigger = mobile.current?.getClientRects().length ? mobile.current : input.current;
    trigger?.focus({ preventScroll: true });
  }

  return (
    <>
      <div className={className} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}>
        <button ref={mobile} type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-sm md:hidden" onClick={() => setMode("search")}>
          <Search className="size-4" aria-hidden /> Find or add
        </button>
        <div className="relative hidden md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input ref={input} className="w-full bg-background pl-9" role="combobox" type="text" autoComplete="off"
            aria-label="Find or add a book" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-results`}
            aria-activedescendant={expanded && options[activeIndex] ? `${id}-${options[activeIndex].id}` : undefined}
            placeholder="Find or add a book…" value={query} onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(null);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                if (options.length) {
                  const next = event.key === "ArrowDown" ? (activeIndex + 1) % options.length
                    : activeIndex <= 0 ? options.length - 1 : activeIndex - 1;
                  setActive(options[next].id);
                  document.getElementById(`${id}-${options[next].id}`)?.scrollIntoView({ block: "nearest" });
                }
              } else if (event.key === "Enter" && expanded && options.length) {
                event.preventDefault();
                (options[activeIndex] ?? options[0]).run();
              }
            }} />
          <div hidden={!expanded} className="absolute inset-x-0 top-full z-50 mt-2 max-h-[50dvh] overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
            <ul id={`${id}-results`} role="listbox" aria-label="Matching books">
              {books.map(book => (
                <li key={book.id} role="presentation">
                  <button type="button" id={`${id}-book-${book.id}`} role="option"
                    tabIndex={-1} aria-selected={active === `book-${book.id}`}
                    className="block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                    onMouseEnter={() => setActive(`book-${book.id}`)} onClick={() => openBook(book)}>
                    <span className="block line-clamp-2 break-words font-[family-name:var(--font-serif)] text-lg font-semibold leading-tight">{book.title}</span>
                    <span className="mt-0.5 block break-words text-[13px] text-muted-foreground">
                      {[book.author, book.status].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
              {actions.map((action, index) => (
                <li role="presentation" key={action.mode}>
                  <button type="button" role="option" tabIndex={-1} id={`${id}-${action.mode}`}
                    aria-selected={active === action.mode}
                    className="block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                    onClick={options[books.length + index].run}>{action.label}</button>
                </li>
              ))}
            </ul>
            {term && books.length === 0 && (
              <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                {!current ? "Searching…" : current.error ? "Could not search books." : "No matching books."}
              </p>
            )}
          </div>
        </div>
      </div>
      {mode && <AddBookModal initialMode={mode} initialQuery={query.trim()} restoreFocus={restoreFocus}
        onClose={() => setMode(null)} onOpenBook={book => { setMode(null); openBook(book); }}
        onAdded={book => { publishBookChange({ book, added: true }); setQuery(""); setResult(null); }} />}
      {selected && (
        <BookModal key={selected.id} book={selected} presentation="dialog"
          onClose={() => setSelected(null)} restoreFocus={restoreFocus}
          onUpdated={(book, relatedBookIds) => { setSelected(book); publishBookChange({ book, relatedBookIds }); }}
          onImported={(book) => publishBookChange({ book })}
          onDeleted={(deletedId) => publishBookChange({ deletedId })}
        />
      )}
    </>
  );
}
