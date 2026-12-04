"use client";

import { Book } from "@/lib/types";
import BookCover from "./BookCover";
import BookProgress from "./BookProgress";
import RatingStars from "./RatingStars";

interface Props {
  book: Book;
  featured: boolean;
  queuePosition?: number;
  onClick: () => void;
}

export default function BookCard({ book, featured, queuePosition, onClick }: Props) {
  return (
    <div className={`relative overflow-hidden rounded-lg text-card-foreground ${featured ? "rounded-xl border bg-card hover:bg-accent/50" : "hover:bg-accent/50"}`}>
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
        className={`flex w-full cursor-pointer p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring items-start ${featured ? "gap-3 p-3 sm:p-4" : "gap-2 lg:px-1 lg:py-3"}`}
      >
        {queuePosition !== undefined && (
          <span aria-hidden="true" className="hidden min-w-4 shrink-0 pt-1 text-center text-xs text-muted-foreground tabular-nums lg:inline-block">
            {queuePosition}
          </span>
        )}
        <BookCover
          url={book.cover_url}
          calibreCoverUrl={book.calibre_cover_url}
          title={book.title}
          author={book.author}
          size={featured ? "md" : "sm"}
          className={featured ? "h-28 w-20 xl:h-32 xl:w-22" : undefined}
        />
        <div className="@container min-w-0 flex-1">
          <p className={`font-semibold line-clamp-2 [overflow-wrap:anywhere] font-[family-name:var(--font-serif)] ${featured ? "text-xl leading-tight" : "text-lg leading-tight"}`}>
            {book.title}
          </p>
          {book.author && (
            <p className="mt-1 line-clamp-2 break-words text-[13px] leading-snug text-muted-foreground">{book.author}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
            {(book.status === "Reading" || book.status === "Paused") && (
              <BookProgress book={book} edge showUnknown={book.status === "Reading"} />
            )}
            {book.status === "Up Next" && (
              queuePosition !== undefined
                ? <span className="text-xs tabular-nums text-muted-foreground lg:sr-only">Queue position {queuePosition}</span>
                : book.pages !== null && book.pages > 0 && <span className="text-xs tabular-nums text-muted-foreground">{book.pages.toLocaleString()} pages</span>
            )}
            {book.item_type && book.item_type !== "Book" && <span className="text-xs leading-snug text-muted-foreground">{book.item_type}</span>}
            {book.rating !== null && (
              <div className="shrink-0 @min-[18rem]:ml-auto">
                <RatingStars value={book.rating} readonly size={12} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
