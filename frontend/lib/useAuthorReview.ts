import { useEffect, useState } from "react";
import { getAuthorMatches } from "./api";
import type { AuthorMatch } from "./types";

interface AuthorCheck {
  author: string;
}

interface AuthorLookup {
  check: AuthorCheck;
  matches: AuthorMatch[];
  choice?: string | null;
  failed?: boolean;
}

export function useAuthorReview() {
  const [check, setCheck] = useState<AuthorCheck | null>(null);
  const [lookup, setLookup] = useState<AuthorLookup>();
  const current = lookup && lookup.check === check ? lookup : undefined;
  const choice = current?.choice;
  const blocked = check !== null && (!current || (choice === undefined && (current.failed || current.matches.length > 0)));

  useEffect(() => {
    if (!check) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const matches = await getAuthorMatches(check.author, controller.signal);
        if (!controller.signal.aborted) setLookup({ check, matches });
      } catch {
        if (!controller.signal.aborted) setLookup({ check, matches: [], failed: true });
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [check]);

  function start(author: string | null) {
    setCheck(author?.trim() ? { author } : null);
  }

  return {
    author: check?.author,
    matches: current?.matches ?? [],
    choice,
    blocked,
    pending: check !== null && !current,
    failed: current?.failed ?? false,
    selection: check && choice ? { author: choice, author_variant: check.author } : undefined,
    start,
    retry: () => start(check?.author ?? null),
    choose: (choice: string | null | undefined) => {
      setLookup((previous) => previous && previous.check === check ? { ...previous, choice } : previous);
    },
    replaceMatches: (matches: AuthorMatch[]) => {
      setLookup((previous) => previous && previous.check === check ? { ...previous, matches, choice: undefined } : previous);
    },
  };
}
