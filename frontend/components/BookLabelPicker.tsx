"use client";

import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { getGenres, getLists } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DEFAULT_GENRES = [
  "Fiction", "Non-Fiction", "Fantasy", "Science Fiction", "Literary Fiction",
  "Mystery", "Thriller", "Romance", "Horror", "Historical Fiction",
  "Biography", "Philosophy", "Religion", "Self-Help", "Poetry",
];

const nameKey = (value: string) => value.trim().toLowerCase();

export function keepLabelPickerOpen(event: globalThis.KeyboardEvent) {
  if (event.target instanceof HTMLElement && event.target.matches("[data-book-label-picker][aria-expanded=true]")) {
    event.preventDefault();
  }
}

interface Props {
  compact?: boolean;
  kind: "genre" | "list";
  selected: string[];
  onChange: (selected: string[]) => void;
}

export default function BookLabelPicker({ kind, selected, onChange, compact = false }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const popupId = `${id}-options`;
  const label = kind === "genre" ? "Genres" : "Lists";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    if (!open) return;
    let current = true;
    const request = kind === "genre" ? getGenres() : getLists().then((lists) => lists.map(({ name }) => name));
    request.then((names) => {
      if (!current) return;
      setCatalog(names);
      setStatus("loaded");
    }).catch(() => {
      if (current) setStatus("error");
    });
    return () => { current = false; };
  }, [kind, open]);

  const selectedKeys = new Set(selected.map(nameKey));
  const known = new Map<string, string>();
  for (const name of [...(kind === "genre" ? DEFAULT_GENRES : []), ...catalog]) {
    known.set(nameKey(name), name);
  }
  const term = query.trim();
  const search = nameKey(term);
  const options = [...known.entries()]
    .filter(([key]) => !selectedKeys.has(key) && key.includes(search))
    .map(([, name]) => ({ value: name, label: name }));
  if (term && !known.has(search) && !selectedKeys.has(search)) {
    options.push({ value: term, label: `Add “${term}”` });
  }
  const activeIndex = Math.min(active, options.length - 1);
  const activeId = open && activeIndex >= 0 ? `${popupId}-${activeIndex}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function close() {
    setOpen(false);
    setQuery("");
    setActive(-1);
  }

  function choose(value: string) {
    onChange([...selected, value]);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (options.length === 0) return;
      const next = event.key === "ArrowDown"
        ? (activeIndex + 1) % options.length
        : activeIndex <= 0 ? options.length - 1 : activeIndex - 1;
      setActive(next);
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (open && event.key === "Enter") {
      event.preventDefault();
      const option = options[activeIndex] ?? (term ? options[0] : undefined);
      if (option) choose(option.value);
    }
  }

  const chips = selected.map((value) => (
    <Button key={value} type="button" size="sm" variant="secondary"
      className="h-auto min-h-7 max-w-full gap-1 whitespace-normal rounded-full px-2 text-xs"
      aria-label={`Remove ${kind} ${value}`}
      onClick={() => {
        onChange(selected.filter((name) => name !== value));
        inputRef.current?.focus();
      }}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span><X aria-hidden="true" />
    </Button>
  ));

  return (
    <div className="space-y-2">
      {compact ? (
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-[family-name:var(--font-serif)] text-xl font-semibold">{label}</h3>
          <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(true)}>Add to list</Button>
        </div>
      ) : <Label htmlFor={id}>{label}</Label>}
      {compact && !open ? (
        selected.length > 0 && <div className="flex flex-wrap gap-1.5">{chips}</div>
      ) : (
        <div
          className="relative flex min-h-9 min-w-0 flex-wrap items-center gap-1 rounded-md border border-input bg-card py-1 pl-1.5 pr-7 focus-within:ring-2 focus-within:ring-ring"
          onClick={(event) => {
            if (event.target === event.currentTarget) inputRef.current?.focus();
          }}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
        >
          {chips}
          <Input ref={inputRef} autoFocus={compact} aria-label={compact ? label : undefined} id={id} data-book-label-picker="" role="combobox" aria-autocomplete="list"
            aria-expanded={open} aria-controls={open ? popupId : undefined} aria-activedescendant={activeId}
            autoComplete="off" className="h-7 min-w-0 flex-[1_1_7rem] border-0 bg-transparent px-1 py-0 shadow-none focus-visible:ring-0"
            value={query} placeholder={selected.length ? "Add more…" : `Search or add ${label.toLowerCase()}`}
            onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            onChange={(event) => { setQuery(event.target.value); setActive(-1); setOpen(true); }}
            onKeyDown={handleKey} />
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-2.5 size-4 text-muted-foreground" />
        </div>
      )}
      {open && (
        <div className="rounded-md border bg-popover text-popover-foreground shadow-sm">
          <ul id={popupId} role="listbox" aria-label={label} className="max-h-40 overflow-y-auto">
            {options.map((option, index) => (
              <li key={option.value} id={`${popupId}-${index}`} role="option" aria-selected={index === activeIndex}
                className="cursor-pointer break-words px-3 py-2 text-sm hover:bg-accent aria-selected:bg-accent"
                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option.value)}>
                {option.label}
              </li>
            ))}
          </ul>
          {(status === "error" || options.length === 0) && (
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {status === "error" ? `Could not load saved ${label.toLowerCase()}.`
                : status === "loading" ? "Loading…" : "No available matches."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
