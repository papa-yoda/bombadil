"use client";

import { Book } from "@/lib/types";
import BookCover from "./BookCover";
import RatingStars from "./RatingStars";

interface Props {
  book: Book;
  onClick: () => void;
}

export default function BookCard({ book, onClick }: Props) {
  const progress = book.progress != null ? Math.round(book.progress * 100) : 0;

  return (
    <div className="relative overflow-hidden rounded-lg border bg-card text-card-foreground transition-shadow hover:shadow-md">
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onClick();
          }
        }}
        className="flex w-full cursor-pointer gap-3 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <BookCover url={book.cover_url} calibreCoverUrl={book.calibre_cover_url} title={book.title} size="sm" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm line-clamp-2 font-[family-name:var(--font-serif)]">
            {book.title}
          </p>
          <div className="flex items-center gap-1.5 mt-0.5">
            {book.author && (
              <p className="text-xs text-[hsl(var(--muted-foreground))] truncate">{book.author}</p>
            )}
            {book.item_type && <span className="text-xs text-[hsl(var(--muted-foreground))]">{book.item_type}</span>}
            {(book.status === "Reading" || book.status === "Paused") && progress > 0 && (
              <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400 flex-shrink-0">{progress}%</span>
            )}
          </div>
          {book.rating !== null && (
            <div className="mt-1">
              <RatingStars value={book.rating} readonly size={12} />
            </div>
          )}
        </div>
      </div>
      {/* Progress bar as bottom edge strip — adds no height */}
      {book.status === "Reading" && (
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[hsl(var(--muted))]">
          {progress > 0 && (
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${progress}%` }}
            />
          )}
        </div>
      )}
    </div>
  );
}
