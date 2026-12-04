"use client";

import { useEffect, useEffectEvent } from "react";
import type { Book, Status } from "./types";

type BookChange = { book: Book; relatedBookIds?: number[]; added?: boolean } | { deletedId: number };

const changes = new EventTarget();

export function publishBookChange(change: BookChange) {
  changes.dispatchEvent(new CustomEvent("book-change", { detail: change }));
}

export function useBookChanges(onChange: (change: BookChange) => void) {
  const handle = useEffectEvent(onChange);
  useEffect(() => {
    function listener(event: Event) {
      handle((event as CustomEvent<BookChange>).detail);
    }
    changes.addEventListener("book-change", listener);
    return () => changes.removeEventListener("book-change", listener);
  }, []);
}

export function applyBookChange(books: Book[], change: BookChange, status?: Status): Book[] {
  if ("deletedId" in change) return books.filter((book) => book.id !== change.deletedId);
  const { book, relatedBookIds } = change;
  if (relatedBookIds) {
    const affected = new Set(relatedBookIds);
    books = books.map((item) => affected.has(item.id) && item.id !== book.id
      ? { ...item, author: book.author, updated_at: book.updated_at } : item);
  }
  if (status && book.status !== status) return books.filter((item) => item.id !== book.id);
  if (books.some((item) => item.id === book.id)) {
    return books.map((item) => item.id === book.id ? book : item);
  }
  return [...books, book];
}
