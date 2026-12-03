import { BookOpenText } from "lucide-react";
import { cn } from "@/lib/utils";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("items-center", compact ? "hidden gap-2 min-[375px]:flex" : "flex gap-3")}>
      <BookOpenText
        aria-hidden="true"
        strokeWidth={1.65}
        className={cn("shrink-0 text-primary", compact ? "size-6" : "size-7")}
      />
      <span className={cn(
        "font-[family-name:var(--font-serif)] font-semibold leading-none tracking-tight text-foreground",
        compact ? "sr-only text-xl min-[480px]:not-sr-only" : "text-[1.75rem]",
      )}>
        Bombadil
      </span>
    </div>
  );
}
