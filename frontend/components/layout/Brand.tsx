import { cn } from "@/lib/utils";
import { ReadingTrailMark } from "./ReadingTrailMark";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("items-center", compact ? "hidden gap-2 min-[375px]:flex" : "flex gap-3")}>
      <ReadingTrailMark
        className={cn("shrink-0", compact ? "size-7" : "size-9")}
      />
      <span className={cn(
        "font-[family-name:var(--font-serif)] font-bold leading-none tracking-[-0.035em]",
        compact ? "sr-only text-xl min-[480px]:not-sr-only" : "text-[1.5rem]",
      )}>
        Bombadil
      </span>
    </div>
  );
}
