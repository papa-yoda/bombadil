"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { calibreFailures, fetchCalibreStatus, getInbox, type KoSyncDocument } from "@/lib/api";

const storageKey = "reading-tracker-inbox-read";

function readKeys(value: string | null): string[] {
  try {
    const list: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(list) ? list.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function taskKey(doc: KoSyncDocument) {
  return `${doc.book_id === null ? "untracked" : `completion:${doc.book_id}`}:${doc.document}`;
}

const InboxContext = createContext<{
  documents: KoSyncDocument[] | null;
  calibre: ReturnType<typeof calibreFailures>;
  unread: number;
  refresh: () => Promise<void>;
  markRead: (documents: KoSyncDocument[]) => void;
}>({ documents: null, calibre: [], unread: 0, refresh: async () => {}, markRead: () => {} });

export function InboxStatus({ children }: { children: ReactNode }) {
  const [documents, setDocuments] = useState<KoSyncDocument[] | null>(null);
  const [calibre, setCalibre] = useState<ReturnType<typeof calibreFailures>>([]);
  const [read, setRead] = useState(() => {
    try { return readKeys(localStorage.getItem(storageKey)); } catch { return []; }
  });

  const request = useRef(0);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storageKey) setRead(readKeys(event.newValue));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const refresh = useCallback(async () => {
    const version = ++request.current;
    const calibreRequest = fetchCalibreStatus().then(status => {
      if (version === request.current) setCalibre(calibreFailures(status));
    }).catch(() => {});
    const items = await getInbox();
    if (version !== request.current) return;
    setDocuments(items);
    const active = new Set(items.map(taskKey));
    try {
      const stored = readKeys(localStorage.getItem(storageKey));
      const remaining = stored.filter((key) => active.has(key));
      if (remaining.length !== stored.length) localStorage.setItem(storageKey, JSON.stringify(remaining));
    } catch {}
    setRead((current) => {
      const remaining = current.filter((key) => active.has(key));
      return remaining.length === current.length ? current : remaining;
    });
    await calibreRequest;
  }, []);

  useEffect(() => {
    function update() {
      if (document.visibilityState === "visible") void refresh().catch(() => {});
    }
    update();
    const timer = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh]);

  const markRead = useCallback((items: KoSyncDocument[]) => {
    const keys = items.map(taskKey);
    if (!keys.length) return;
    let stored: string[] = [];
    try { stored = readKeys(localStorage.getItem(storageKey)); } catch {}
    const next = [...new Set([...stored, ...keys])];
    if (next.length !== stored.length) {
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch {}
    }
    setRead((current) => {
      const read = [...new Set([...current, ...next])];
      return read.length === current.length ? current : read;
    });
  }, []);

  const readSet = new Set(read);
  const unread = documents?.filter((doc) => !readSet.has(taskKey(doc))).length ?? 0;
  return <InboxContext.Provider value={{ documents, calibre, unread: unread + calibre.length, refresh, markRead }}>{children}</InboxContext.Provider>;
}

export function useInbox() {
  return useContext(InboxContext);
}

export function InboxBadge({ count, className = "" }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={`min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground ${className}`}
      aria-hidden="true">
      {count > 99 ? "99+" : count}
    </span>
  );
}
