"use client";

import { useRef, useState } from "react";
import { forgetAuthorAlias } from "@/lib/api";
import type { AuthorMatch } from "@/lib/types";
import type { useAuthorReview } from "@/lib/useAuthorReview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export function AuthorReviewDialog({ review, onChoose, onClose }: {
  review: ReturnType<typeof useAuthorReview>;
  onChoose: (choice: string | null) => void;
  onClose: () => void;
}) {
  if (!review.author) return null;
  return <AuthorMatchReview author={review.author} matches={review.matches} onChoose={onChoose} onClose={onClose}
    onMatchesChanged={review.replaceMatches} pending={review.pending} failed={review.failed} onRetry={review.retry} />;
}

export default function AuthorMatchReview({ author, matches, onChoose, onMatchesChanged, onClose, pending, failed, onRetry }: {
  author: string;
  matches: AuthorMatch[];
  onChoose: (choice: string | null) => void;
  onMatchesChanged: (matches: AuthorMatch[]) => void;
  onClose: () => void;
  pending?: boolean;
  failed?: boolean;
  onRetry?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function forget(preferred: string) {
    setBusy(true);
    setError("");
    try {
      onMatchesChanged(await forgetAuthorAlias(author, preferred));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not forget the saved match.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="w-[calc(100%_-_2rem)] max-w-sm rounded-lg"
        onOpenAutoFocus={(event) => {
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          event.preventDefault();
          heading.current?.focus();
        }} onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}>
        <DialogTitle ref={heading} tabIndex={-1} className="pr-6 outline-none">
          {pending ? "Checking author names…" : failed ? "Could not check author names" :
            matches.length ? "Similar authors found" : "No similar authors found"}
        </DialogTitle>
        <div className="max-h-[45vh] space-y-2 overflow-y-auto">
          {matches.map(({ name, remembered }) => (
            <div key={name} className="flex flex-wrap items-start gap-1">
              <Button type="button" variant="secondary" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal"
                disabled={busy} onClick={() => onChoose(name)}>Use {name}</Button>
              {remembered && (
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => forget(name)}>Forget this match</Button>
              )}
            </div>
          ))}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {failed && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button>}
          <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal"
            disabled={busy || pending} onClick={() => onChoose(null)}>Keep {author}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
