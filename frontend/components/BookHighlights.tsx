"use client";

import { deleteHighlight, getHighlights, saveHighlight } from "@/lib/api";
import { Highlight, HighlightInput } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useState } from "react";

const EMPTY_QUOTE: HighlightInput = { quote: "", note: null, location: null, source_url: null };

function highlightLocation(item: Highlight, bookLabels: Set<string>) {
  const location = item.location;
  if (item.source !== "koreader" || !location) return location;

  // KOReader uploads store the chapter followed by an optional page.
  const pageSuffix = location.match(/ · (Page -?\d+)$/);
  const chapter = pageSuffix ? location.slice(0, pageSuffix.index) : location;
  return bookLabels.has(chapter.trim().toLowerCase()) ? pageSuffix?.[1] : location;
}

export default function BookHighlights({ bookId, title, author }: {
  bookId: number;
  title: string;
  author: string | null;
}) {
  const [highlights, setHighlights] = useState<Highlight[] | null>(null);
  const [draft, setDraft] = useState<HighlightInput | null>(null);
  const [editing, setEditing] = useState<number>();
  const [deleteId, setDeleteId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getHighlights(bookId).then((items) => {
      if (active) setHighlights(items);
    }).catch(() => {
      if (active) setError("Could not load highlights.");
    });
    return () => { active = false; };
  }, [bookId]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update highlights.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setDraft(null);
    setEditing(undefined);
  };

  const save = () => {
    if (!draft?.quote.trim()) return;
    void run(async () => {
      const saved = await saveHighlight(bookId, draft, editing);
      setHighlights((items) => {
        if (editing == null) return [saved, ...(items ?? [])];
        return items?.map((item) => item.id === saved.id ? saved : item) ?? [saved];
      });
      cancel();
    });
  };

  const bookLabels = new Set([
    title,
    ...(author ? [author, `${title} · ${author}`, `${title} - ${author}`, `${title} by ${author}`] : []),
  ].map((label) => label.trim().toLowerCase()));

  return (
    <section className="space-y-3 border-t pt-5" aria-label="Highlights">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-[family-name:var(--font-serif)] text-base font-semibold leading-tight">Highlights {highlights && <span className="font-sans text-sm font-normal text-muted-foreground">{highlights.length}</span>}</h3>
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="outline" disabled={busy || draft != null} onClick={() => setDraft(EMPTY_QUOTE)}>
            Add quote
          </Button>
        </div>
      </div>

      {draft && (
        <div className="space-y-2 rounded-md border p-3">
          <Textarea autoFocus aria-label="Quote" placeholder="Quote" value={draft.quote} onChange={(e) => setDraft({ ...draft, quote: e.target.value })} />
          <Textarea aria-label="Quote note" placeholder="Note (optional)" value={draft.note ?? ""} onChange={(e) => setDraft({ ...draft, note: e.target.value || null })} />
          <Input aria-label="Quote location" placeholder="Page or location (optional)" value={draft.location ?? ""} onChange={(e) => setDraft({ ...draft, location: e.target.value || null })} />
          <Input aria-label="Quote source URL" type="url" placeholder="Source URL (optional)" value={draft.source_url ?? ""} onChange={(e) => setDraft({ ...draft, source_url: e.target.value || null })} />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
            <Button type="button" size="sm" disabled={busy || !draft.quote.trim()} onClick={save}>Save quote</Button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {highlights?.map((item) => {
        const location = highlightLocation(item, bookLabels);
        const sourceUrl = item.source_url && /^https?:\/\//i.test(item.source_url) ? item.source_url : null;

        return (
          <article key={item.id} className="space-y-2 py-2">
            <blockquote className="max-w-[65ch] whitespace-pre-wrap break-words border-l-2 pl-3 font-[family-name:var(--font-serif)] text-base leading-relaxed">{item.quote}</blockquote>
            {item.note && <p className="whitespace-pre-wrap break-words text-sm">{item.note}</p>}
            {(location || sourceUrl || item.source === "manual") && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {(location || sourceUrl) && (
                  <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                    {location && <span>{location}</span>}
                    {sourceUrl && (
                      <a href={sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">Source</a>
                    )}
                  </p>
                )}
                {item.source === "manual" && (
                  <div className="flex gap-1">
                    {deleteId === item.id ? (
                      <>
                        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => run(async () => {
                          await deleteHighlight(bookId, item.id);
                          setHighlights((items) => items?.filter((other) => other.id !== item.id) ?? []);
                          setDeleteId(undefined);
                        })}>Confirm delete</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDeleteId(undefined)}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" size="sm" variant="ghost" disabled={busy || !!draft} onClick={() => {
                          setEditing(item.id);
                          setDraft({ quote: item.quote, note: item.note, location: item.location, source_url: item.source_url });
                        }}>Edit quote</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy || !!draft} onClick={() => setDeleteId(item.id)}>Delete quote</Button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
