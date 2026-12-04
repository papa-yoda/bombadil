"use client";

import { Button } from "@/components/ui/button";
import { findSimilarBooks, getAiIntegrationStatus, importRecommendation } from "@/lib/api";
import { AiLookupCandidate, AuthorMatch, Book } from "@/lib/types";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import BookCover from "./BookCover";
import BombadilLoading from "./BombadilLoading";
import AuthorMatchReview from "./AuthorMatchReview";

type ImportStatus = "adding" | "added" | "in library";

export default function SimilarBooks({ bookId, onImported }: {
  bookId: number;
  onImported: (book: Book) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    getAiIntegrationStatus().then(({ enabled }) => setEnabled(enabled)).catch(() => {});
  }, []);

  const [results, setResults] = useState<AiLookupCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [imports, setImports] = useState<Record<string, ImportStatus>>({});
  const [searchError, setSearchError] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState<{ key: string; matches: AuthorMatch[] } | null>(null);

  const find = async () => {
    setSearching(true);
    setSearchError(null);
    try {
      setResults(await findSimilarBooks(bookId));
      setReview(null);
      setImportErrors({});
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "AI Integration could not find similar books.");
    } finally {
      setSearching(false);
    }
  };

  const add = async (candidate: AiLookupCandidate, key: string, preferred?: string | null) => {
    setImports((current) => ({ ...current, [key]: "adding" }));
    setImportErrors((current) => ({ ...current, [key]: "" }));
    try {
      const result = await importRecommendation({
        ...candidate, ...(preferred && candidate.author && { author: preferred, author_variant: candidate.author }),
      });
      setReview((current) => current?.key === key ? null : current);
      setImports((current) => ({ ...current, [key]: result.already_added ? "in library" : "added" }));
      onImported(result.book);
    } catch (err) {
      setImports((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setImportErrors((current) => ({
        ...current, [key]: err instanceof Error ? err.message : "Could not add this book.",
      }));
    }
  };

  if (!enabled) return null;

  return (
    <section className="space-y-3 border-t pt-5" aria-label="Similar books">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-[family-name:var(--font-serif)] text-xl font-semibold leading-tight">Similar books</h3>
        <Button
          type="button" size="sm" variant="outline" className="gap-1.5"
          onClick={find} disabled={searching || Object.values(imports).includes("adding")}
        >
          <Sparkles aria-hidden="true" />
          {results ? "Refresh suggestions" : "Find similar books"}
        </Button>
      </div>
      {searching && <BombadilLoading label="Looking for similar books…" />}
      {searchError && <p role="alert" className="text-sm text-destructive">{searchError}</p>}
      {!searching && results?.length === 0 && <p className="text-sm text-muted-foreground">No similar books found.</p>}
      {results?.map((candidate) => {
        const key = `${candidate.title}:${candidate.author ?? ""}`;
        const status = imports[key];
        const currentReview = review?.key === key ? review : null;
        return (
          <article key={key} className="space-y-2 rounded-lg border p-3">
            <div className="flex gap-3">
              <BookCover url={candidate.cover_url} title={candidate.title} author={candidate.author} size="sm" />
              <div className="min-w-0 space-y-1">
                <h4 className="break-words text-sm font-medium">{candidate.title}</h4>
                <p className="text-xs text-muted-foreground">
                  {[candidate.author, candidate.item_type, candidate.year, candidate.edition, !candidate.sources.length && "Unverified"].filter(Boolean).join(" · ")}
                </p>
                {(candidate.pages || candidate.isbn || candidate.genres.length > 0) && (
                  <p className="break-words text-xs text-muted-foreground">
                    {[
                      candidate.pages ? `${candidate.pages} pages` : null,
                      candidate.isbn ? `ISBN ${candidate.isbn}` : null,
                      ...candidate.genres,
                    ].filter(Boolean).join(" · ")}
                  </p>
                )}
                {candidate.reason && <p className="break-words text-sm">{candidate.reason}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {candidate.sources.length > 0 && (
                <details className="min-w-0 flex-1 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Sources</summary>
                  <ul className="mt-1 space-y-1">
                    {candidate.sources.map((source) => (
                      <li key={source.url}>
                        <a className="break-words underline underline-offset-2" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <Button
                type="button" size="sm" variant="outline" className="ml-auto"
                aria-label={status ? undefined : `Add ${candidate.title} to backlog`}
                onClick={() => {
                  if (candidate.author && candidate.author_matches?.length) {
                    setReview({ key, matches: candidate.author_matches });
                  } else {
                    add(candidate, key);
                  }
                }} disabled={status != null}
              >
                {status === "adding" ? "Adding…" : status === "added" ? "Added to backlog" : status === "in library" ? "Already in library" : "Add to backlog"}
              </Button>
            </div>
            {candidate.author && currentReview && (
              <AuthorMatchReview author={candidate.author} matches={currentReview.matches} onClose={() => setReview(null)}
                onChoose={(choice) => { setReview(null); add(candidate, key, choice); }}
                onMatchesChanged={(matches) => {
                  setReview((current) => current?.key === key ? { key, matches } : current);
                  setResults((current) => current?.map((item) => item.author === candidate.author
                    ? { ...item, author_matches: matches } : item) ?? null);
                }} />
            )}
            {importErrors[key] && <p role="alert" className="text-sm text-destructive">{importErrors[key]}</p>}
          </article>
        );
      })}
    </section>
  );
}
