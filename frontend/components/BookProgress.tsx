import type { Book } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function BookProgress({ book, edge = false }: { book: Book; edge?: boolean }) {
  const pages = book.pages && book.pages > 0 ? book.pages : null;
  const position = book.current_page ?? (
    pages !== null && book.progress !== null ? Math.round(pages * book.progress) : null
  );
  const fraction = pages !== null && position !== null ? position / pages : book.progress;
  const percent = fraction === null ? null : Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  if (position === null && percent === null) return null;

  const label = position !== null
    ? `Page ${position}${pages !== null ? ` of ${pages}` : ""}`
    : `${percent}% read`;

  return (
    <div className={edge ? undefined : "mt-1 max-w-64 space-y-1"}>
      <p className={cn("leading-snug text-muted-foreground tabular-nums", edge ? "text-xs" : "text-[13px]")}>{label}</p>
      {percent !== null && (
        <div
          role="progressbar"
          aria-label="Reading progress"
          aria-valuenow={percent}
          aria-valuetext={label}
          className={cn("h-[3px] overflow-hidden bg-border", edge ? "absolute inset-x-0 bottom-0" : "rounded-full")}
        >
          <div className="h-full bg-progress" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
}
