"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { getAuthors } from "@/lib/api";
import { Input } from "@/components/ui/input";

const searchKey = (name: string) => name.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

export default function AuthorPicker({ value, onChange }: {
  value: string | null;
  onChange: (author: string | null, existing: boolean) => void;
}) {
  const id = useId();
  const [authors, setAuthors] = useState<string[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const open = query !== null;
  const term = query?.trim() ?? "";
  const search = searchKey(term);
  const options: { value: string | null; label: string; existing: boolean }[] = authors
    .filter((author) => searchKey(author).includes(search))
    .map((author) => ({ value: author, label: author, existing: true }));
  if (term && !authors.includes(term)) options.push({ value: term, label: `Use “${term}”`, existing: false });
  if (!term && value) options.unshift({ value: null, label: "Clear author", existing: false });
  const activeId = open && options[active] ? `${id}-${active}` : undefined;

  useEffect(() => {
    let current = true;
    getAuthors().then((names) => { if (current) setAuthors(names); })
      .catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function close() {
    setQuery(null);
    setActive(-1);
  }

  function choose(option: (typeof options)[number]) {
    onChange(option.value, option.existing);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setQuery("");
      if (options.length) setActive(event.key === "ArrowDown"
        ? (active + 1) % options.length : active <= 0 ? options.length - 1 : active - 1);
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (open && event.key === "Enter") {
      event.preventDefault();
      const option = options[active] ?? options.find((item) => item.value === term);
      if (option) choose(option);
    }
  }

  return (
    <div className="relative">
      <Input aria-label="Author" role="combobox" aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-activedescendant={activeId} data-book-label-picker=""
        autoComplete="off" className="pr-8" value={query ?? value ?? ""} placeholder={value || "Search or enter an author"}
        onFocus={() => setQuery("")} onClick={() => { if (!open) setQuery(""); }} onBlur={close}
        onChange={(event) => { setQuery(event.target.value); setActive(-1); }} onKeyDown={handleKey} />
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-2.5 size-4 text-muted-foreground" />
      {open && (
        <div className="mt-1 rounded-md border bg-popover text-popover-foreground shadow-sm">
          <ul id={id} role="listbox" aria-label="Author options" className="max-h-40 overflow-y-auto">
            {options.map((option, index) => (
              <li key={option.value} id={`${id}-${index}`} role="option" aria-selected={index === active}
                className="cursor-pointer break-words px-3 py-2 text-sm hover:bg-accent aria-selected:bg-accent"
                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
                {option.label}
              </li>
            ))}
          </ul>
          {loadError && <p role="status" className="px-3 py-2 text-xs">Could not load authors. You can still enter a name.</p>}
        </div>
      )}
    </div>
  );
}
