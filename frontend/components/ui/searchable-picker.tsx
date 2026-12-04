"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

export default function SearchablePicker({
  id, label, value, choices, onChange, placeholder, searchKey, clearLabel, status, className, maxLength, required,
}: {
  id?: string;
  label: string;
  value: string | null;
  choices: string[];
  onChange: (value: string | null, existing: boolean) => void;
  placeholder: string;
  searchKey: (value: string) => string;
  clearLabel?: string;
  status?: string;
  className?: string;
  maxLength?: number;
  required?: boolean;
}) {
  const popupId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const open = query !== null;
  const term = query?.trim() ?? "";
  const search = searchKey(term);
  const options: { value: string | null; label: string; existing: boolean }[] = choices
    .filter((choice) => searchKey(choice).includes(search))
    .map((choice) => ({ value: choice, label: choice, existing: true }));
  if (term && !choices.includes(term)) options.push({ value: term, label: `Use “${term}”`, existing: false });
  if (!term && value && clearLabel) options.unshift({ value: null, label: clearLabel, existing: false });
  const activeId = open && options[active] ? `${popupId}-${active}` : undefined;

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
    <div>
      <div className="relative">
        <Input id={id} aria-label={id ? undefined : label} maxLength={maxLength} required={required} role="combobox" aria-autocomplete="list" aria-expanded={open}
          aria-controls={open ? popupId : undefined} aria-activedescendant={activeId} data-book-label-picker=""
          autoComplete="off" className={cn("pr-8", className)} value={query ?? value ?? ""} placeholder={value || placeholder}
          onFocus={() => setQuery("")} onClick={() => { if (!open) setQuery(""); }} onBlur={close}
          onChange={(event) => { setQuery(event.target.value); setActive(-1); }} onKeyDown={handleKey} />
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      {open && (
        <div className="mt-1 rounded-md border bg-popover text-popover-foreground shadow-sm">
          <ul id={popupId} role="listbox" aria-label={`${label} options`} className="max-h-40 overflow-y-auto">
            {options.map((option, index) => (
              <li key={option.value} id={`${popupId}-${index}`} role="option" aria-selected={index === active}
                className="cursor-pointer break-words px-3 py-2 text-sm hover:bg-accent aria-selected:bg-accent"
                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
                {option.label}
              </li>
            ))}
          </ul>
          {status && <p role="status" className="px-3 py-2 text-xs">{status}</p>}
        </div>
      )}
    </div>
  );
}
