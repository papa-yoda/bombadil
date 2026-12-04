import type { Book } from "./types";

export function progressPercentage(fraction: number | null): number | null {
  return fraction === null || !Number.isFinite(fraction)
    ? null
    : Math.round(Math.max(0, Math.min(1, fraction)) * 100);
}

export function bookProgressPercentage({ pages, current_page, progress }: Pick<Book, "pages" | "current_page" | "progress">) {
  const saved = progressPercentage(progress);
  if (saved !== null) return saved;
  if (current_page === 0) return 0;
  return pages !== null && pages > 0 && current_page !== null
    ? progressPercentage(current_page / pages)
    : null;
}
