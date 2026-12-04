import { getBooks, getEbookStorage, searchCalibreBooks, searchOpenLibrary } from "@/lib/api";
import type { Book, OpenLibraryResult } from "@/lib/types";

export type BookSearchResult = {
  title: string;
  author: string | null;
  book?: Book;
  catalog?: OpenLibraryResult;
  calibre?: Awaited<ReturnType<typeof searchCalibreBooks>>[number];
};

export const BOOK_SEARCH_DELAY = 300;
export const calibreFormats = [".epub", ".pdf", ".mobi", ".azw3", ".cbz", ".cbr", ".fb2"];

export function importableFormats(entry: BookSearchResult["calibre"]) {
  return (entry?.formats ?? []).filter(format => calibreFormats.includes(`.${format.toLowerCase()}`));
}

function matchKey(title: string, author: string) {
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  const parts = author.split(",");
  const name = parts.length === 2 ? `${parts[1].trim()} ${parts[0].trim()}` : author;
  return JSON.stringify([normalize(title), normalize(name)]);
}

export function canGroup(first: BookSearchResult, second: BookSearchResult) {
  const calibreLink = first.book?.calibre_id && second.calibre
    ? [first.book.calibre_id, second.calibre.id]
    : second.book?.calibre_id && first.calibre ? [second.book.calibre_id, first.calibre.id] : null;
  if (calibreLink) return calibreLink[0] === calibreLink[1];
  const isbn = (row: BookSearchResult) => (row.catalog?.isbn ?? row.book?.isbn)?.replace(/[\s-]/g, "").toUpperCase();
  const a = isbn(first);
  const b = isbn(second);
  return Boolean(first.author && second.author
    && matchKey(first.title, first.author) === matchKey(second.title, second.author)
    && (!a || !b || a === b));
}

export function groupSearchResults(rows: BookSearchResult[]) {
  return [
    { label: "In Bombadil", rows: rows.filter(row => row.book) },
    { label: "Available to add", rows: rows.filter(row => !row.book) },
  ].filter(group => group.rows.length);
}

export function librarySearchRows(books: Book[]): BookSearchResult[] {
  return books.map(book => ({ title: book.title, author: book.author, book }));
}

export async function searchAllBookSources(
  term: string,
  signal: AbortSignal,
  onLibrary: (rows: BookSearchResult[]) => void,
) {
  const library = getBooks({ search: term, limit: 20 }, signal).then(({ books }) => {
    const rows = librarySearchRows(books);
    if (!signal.aborted) onLibrary(rows);
    return rows;
  });
  const catalog = searchOpenLibrary(term, undefined, signal).then<BookSearchResult[]>(items =>
    items.map(catalog => ({ title: catalog.title, author: catalog.author, catalog })));
  const calibre = getEbookStorage(signal).then<BookSearchResult[]>(async storage => storage.calibre_available
    ? (await searchCalibreBooks(term, signal)).map(calibre => ({ title: calibre.title, author: calibre.author, calibre }))
    : []);
  const sources = await Promise.allSettled([library, catalog, calibre]);
  const rows: BookSearchResult[] = [];
  const errors: string[] = [];
  const labels = ["Bombadil", "Open Library", "Calibre"];
  sources.forEach((source, index) => {
    if (source.status === "rejected") {
      errors.push(labels[index]);
      return;
    }
    for (const row of source.value) {
      const match = rows.findIndex(other => canGroup(other, row)
        && !(row.catalog && other.catalog) && !(row.book && other.book) && !(row.calibre && other.calibre));
      if (match < 0) rows.push(row);
      else rows[match] = { ...rows[match], ...row, title: rows[match].title, author: rows[match].author };
    }
  });
  return { rows, errors };
}
