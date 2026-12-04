import type { Book } from "@/lib/types";
import { bookProgressPercentage } from "@/lib/readingProgress";
import { cn } from "@/lib/utils";

export default function BookProgress({ book, edge = false, showUnknown = false }: {
  book: Pick<Book, "pages" | "current_page" | "progress">;
  edge?: boolean;
  showUnknown?: boolean;
}) {
  const percent = bookProgressPercentage(book);
  if (percent === null && !showUnknown && book.current_page === null && book.progress === null) return null;
  const label = percent === null ? "Progress unknown" : `${percent}% read`;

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
