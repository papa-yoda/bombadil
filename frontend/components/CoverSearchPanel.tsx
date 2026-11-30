"use client";

import { searchCovers } from "@/lib/api";
import { Search } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Props {
  defaultQuery: string;
  isbn?: string;
  onSelect: (url: string) => void;
  onClose: () => void;
}

export default function CoverSearchPanel({ defaultQuery, isbn, onSelect, onClose }: Props) {
  const [query, setQuery] = useState(defaultQuery);
  const [results, setResults] = useState<{ url: string; source: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});

  const onImageLoad = useCallback((url: string, img: HTMLImageElement) => {
    setResolutions((prev) => ({
      ...prev,
      [url]: `${img.naturalWidth}x${img.naturalHeight}`,
    }));
  }, []);

  const search = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const r = await searchCovers(query, isbn);
      setResults(r);
      setResolutions({});
      setSearched(true);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && search()}
          placeholder="Search for covers..."
          className="text-sm"
          autoFocus
        />
        <Button onClick={search} size="sm" className="gap-1 flex-shrink-0">
          <Search size={14} />
          {searching ? "..." : "Search"}
        </Button>
        <Button onClick={onClose} size="sm" variant="ghost" className="flex-shrink-0">
          Cancel
        </Button>
      </div>

      {results.length > 0 && (
        <div className="grid grid-cols-4 gap-2 max-h-64 overflow-y-auto">
          {results.map((cover, i) => (
            <button
              key={i}
              onClick={() => onSelect(cover.url)}
              className="relative group rounded-md overflow-hidden border hover:border-[hsl(var(--primary))] hover:ring-2 hover:ring-[hsl(var(--primary))] transition-all"
            >
              <img
                src={cover.url}
                alt="Cover option"
                className="w-full aspect-[2/3] object-cover"
                loading="lazy"
                onLoad={(e) => onImageLoad(cover.url, e.currentTarget)}
              />
              <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[10px] px-1 py-0.5 text-center">
                {resolutions[cover.url] ?? "..."} · {cover.source === "google" ? "Google" : cover.source === "longitood" ? "Longitood" : "Open Library"}
              </span>
            </button>
          ))}
        </div>
      )}

      {searched && results.length === 0 && (
        <p className="text-sm text-[hsl(var(--muted-foreground))] text-center py-2">
          No covers found. Try a different search.
        </p>
      )}
    </div>
  );
}
