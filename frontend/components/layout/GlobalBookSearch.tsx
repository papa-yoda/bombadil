"use client";

import { FileCheck, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import AddBookModal from "@/components/AddBookModal";
import BookCover from "@/components/BookCover";
import BookModal from "@/components/BookModal";
import { publishBookChange } from "@/lib/bookChanges";
import { Input } from "@/components/ui/input";
import { getAiIntegrationStatus } from "@/lib/api";
import { BOOK_SEARCH_DELAY, groupSearchResults, importableFormats, searchAllBookSources, type BookSearchResult } from "@/lib/bookSearch";
import type { Book } from "@/lib/types";

export default function GlobalBookSearch({ className }: { className?: string }) {
  const [mode, setMode] = useState<"search" | "catalog" | "ai" | "manual" | null>(null);
  const [match, setMatch] = useState<{ row: BookSearchResult; rows: BookSearchResult[] } | null>(null);
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(null);
  const mobile = useRef<HTMLButtonElement>(null);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Book | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [result, setResult] = useState<{ query: string; rows: BookSearchResult[]; errors?: string[] } | null>(null);
  const term = query.trim();
  const expanded = open && mode === null && match === null && selected === null;
  const current = result?.query === term ? result : null;
  const rows = current?.rows ?? [];
  const groups = groupSearchResults(rows);
  const optionId = (row: BookSearchResult, index: number) => row.book ? `book-${row.book.id}` : `catalog-${index}`;

  useEffect(() => {
    if (!expanded || !term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const result = await searchAllBookSources(term, controller.signal, rows => setResult({ query: term, rows }));
      if (!controller.signal.aborted) setResult({ query: term, ...result });
    }, BOOK_SEARCH_DELAY);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [expanded, term]);

  function close() {
    setOpen(false);
    setActive(null);
  }

  async function openSearchFallback() {
    const enabled = aiEnabled ?? await getAiIntegrationStatus().then(status => status.enabled).catch(() => false);
    if (input.current?.value.trim() !== term || input.current.getAttribute("aria-expanded") !== "true") return;
    close();
    setMode(enabled ? "ai" : "manual");
  }

  function openBook(book: Book) {
    setSelected(book);
    setQuery("");
    setResult(null);
    close();
  }

  const actions = [
    ...(term && aiEnabled ? [{ mode: "ai" as const, label: "Ask Bombadil" }] : []),
    { mode: "manual" as const, label: "Add manually" },
  ];
  function pick(row: BookSearchResult) {
    if (row.book) openBook(row.book);
    else {
      close();
      setMatch({ row, rows });
    }
  }

  const options = [
    ...groups.flatMap(group => group.rows.map((row, index) => ({ id: optionId(row, index), run: () => pick(row) }))),
    ...actions.map(action => ({ id: action.mode, run: () => { close(); setMode(action.mode); } })),
  ];

  const activeIndex = options.findIndex(option => option.id === active);

  useEffect(() => {
    if (open) void getAiIntegrationStatus().then(({ enabled }) => setAiEnabled(enabled)).catch(() => setAiEnabled(false));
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
    if (trigger === input.current && term) setOpen(true);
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
              if (event.target.value.trim() !== term) setResult(null);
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
              } else if (event.key === "Enter" && expanded && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (options[activeIndex] || rows.length) (options[activeIndex] ?? options[0]).run();
                else if (term && current?.errors?.length === 0) void openSearchFallback();
              }
            }} />
          <div hidden={!expanded} className="absolute inset-x-0 top-full z-50 mt-2 max-h-[50dvh] overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
            {term && (!current?.errors || current.errors.length > 0 || rows.length === 0) && (
              <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                {!current?.errors ? "Searching all sources…" : current.errors.length
                  ? `Could not search ${current.errors.join(", ")}.` : "No title or author matches."}
              </p>
            )}
            <ul id={`${id}-results`} role="listbox" aria-label="Matching books">
              {groups.map((group, groupIndex) => (
                <li key={group.label} role="presentation" className={groupIndex ? "mt-1 border-t pt-1" : undefined}>
                  <div id={`${id}-group-${groupIndex}`} className="px-3 py-1 text-sm font-medium text-muted-foreground">{group.label}</div>
                  <ul role="group" aria-labelledby={`${id}-group-${groupIndex}`}>
                    {group.rows.map((row, index) => {
                      const option = optionId(row, index);
                      return (
                        <li key={option} role="presentation">
                          <button type="button" id={`${id}-${option}`} role="option"
                            tabIndex={-1} aria-selected={active === option}
                            className="flex w-full items-center gap-3 rounded-sm px-3 py-2 text-left hover:bg-accent aria-selected:bg-accent"
                            onMouseDown={event => event.preventDefault()}
                            onMouseEnter={() => setActive(option)} onClick={() => pick(row)}>
                            <span aria-hidden="true" className="shrink-0">
                              <BookCover url={row.book?.cover_url ?? (row.book?.calibre_cover_url ? null : row.catalog?.cover_url ?? null)}
                                calibreCoverUrl={row.book?.calibre_cover_url} title={row.title} author={row.author} size="sm" className="h-15 w-10" />
                            </span>
                            <span className="min-w-0">
                              <span className="line-clamp-2 font-[family-name:var(--font-serif)] text-base font-semibold leading-tight [overflow-wrap:anywhere]">{row.title}</span>
                              {!row.book && row.catalog?.subtitle && <span className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{row.catalog.subtitle}</span>}
                              <span className="mt-1 line-clamp-2 text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                                {[row.author, row.book?.status, !row.book && row.catalog?.year].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            {importableFormats(row.calibre).length > 0 && (
                              <FileCheck aria-label="Matching file found in Calibre" className="ml-auto size-4 shrink-0 text-muted-foreground" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
              {actions.map((action, index) => (
                <li role="presentation" key={action.mode} className={index === 0 && term ? "mt-1 border-t pt-1" : undefined}>
                  <button type="button" role="option" tabIndex={-1} id={`${id}-${action.mode}`}
                    aria-selected={active === action.mode}
                    className="block w-full rounded-sm px-3 py-2 text-left text-sm font-medium hover:bg-accent aria-selected:bg-accent"
                    onMouseDown={event => event.preventDefault()}
                    onMouseEnter={() => setActive(action.mode)}
                    onClick={options[rows.length + index].run}>{action.label}</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {(mode || match) && <AddBookModal initialMatch={match ?? undefined} initialMode={mode ?? undefined} initialQuery={query.trim()} restoreFocus={restoreFocus}
        onClose={() => { setMode(null); setMatch(null); }} onOpenBook={book => { setMode(null); setMatch(null); openBook(book); }}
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
