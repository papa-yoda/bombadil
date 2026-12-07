"use client";

import { useEffect, useState } from "react";
import { getAuthors } from "@/lib/api";
import SearchablePicker from "@/components/ui/searchable-picker";

const searchKey = (name: string) => name.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

export default function AuthorPicker({ id, value, onChange }: {
  id?: string;
  value: string | null;
  onChange: (author: string | null, existing: boolean) => void;
}) {
  const [authors, setAuthors] = useState<string[]>([]);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let current = true;
    getAuthors().then((names) => { if (current) setAuthors(names); })
      .catch(() => { if (current) setLoadError(true); });
    return () => { current = false; };
  }, []);

  return (
    <SearchablePicker id={id} label="Author" value={value} choices={authors} onChange={onChange}
      placeholder="Search or enter an author" searchKey={searchKey} clearLabel="Clear author"
      status={loadError ? "Could not load authors. You can still enter a name." : undefined} />
  );
}
