import type { Book } from "@/lib/types";
import { bookProgressPercentage } from "@/lib/readingProgress";
import { cn } from "@/lib/utils";

export default function BookProgress({ book, edge = false, showEmptyTrack = false, hideLabel = false, fullWidth = false }: {
  book: Pick<Book, "pages" | "current_page" | "progress">;
  edge?: boolean;
  fullWidth?: boolean;
  hideLabel?: boolean;
  showEmptyTrack?: boolean;
}) {
  const percent = bookProgressPercentage(book);
  if (percent === null && !edge && !showEmptyTrack) return null;
  const label = percent === null ? undefined : `${percent}% read`;

  return (
    <div className={edge ? undefined : cn("mt-1 space-y-1", !fullWidth && "max-w-64")}>
      {label && !hideLabel && (
        <p className={cn("leading-snug text-muted-foreground tabular-nums", edge ? "text-xs" : "text-[13px]")}>{label}</p>
      )}
      <div
        role={percent === null ? undefined : "progressbar"}
        aria-label={percent === null ? undefined : "Reading progress"}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={label}
        className={cn("h-[3px] overflow-hidden bg-border", edge ? "absolute inset-x-0 bottom-0" : "rounded-full")}
      >
        {percent !== null && <div className="h-full bg-progress" style={{ width: `${percent}%` }} />}
      </div>
    </div>
  );
}
