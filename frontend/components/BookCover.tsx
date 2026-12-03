"use client";

import Image from "next/image";
import { useState } from "react";
import { cn } from "@/lib/utils";

interface Props {
  url: string | null;
  calibreCoverUrl?: string | null;
  title: string;
  author: string | null | undefined;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZES = {
  sm: { w: 48, h: 64, cls: "w-12 h-16" },
  md: { w: 80, h: 112, cls: "w-20 h-28" },
  lg: { w: 128, h: 192, cls: "w-32 h-48" },
};

export default function BookCover({ url, calibreCoverUrl, title, author, size = "md", className }: Props) {
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const { w, h, cls } = SIZES[size];
  const effectiveUrl = [url, calibreCoverUrl].find((source) => source && !failedUrls.includes(source));

  if (!effectiveUrl) {
    return (
      <div aria-hidden="true" className={cn(cls, "flex shrink-0 flex-col justify-between gap-0.5 overflow-hidden rounded-md border bg-secondary text-secondary-foreground", size === "sm" ? "p-1" : "p-2", className)}>
        <span className={cn("hyphens-auto break-words font-[family-name:var(--font-serif)] font-semibold", size === "sm" ? "line-clamp-3 text-[10px] leading-[1.05]" : "line-clamp-3 text-[13px] leading-tight")}>{title}</span>
        {author && <span className={cn("line-clamp-2 break-words text-muted-foreground", size === "sm" ? "text-[9px] leading-none" : "text-[10px] leading-tight")}>{author}</span>}
      </div>
    );
  }

  return (
    <div className={cn(cls, "relative flex-shrink-0", className)}>
      <Image
        src={effectiveUrl}
        alt={`Cover of ${title}`}
        width={w}
        height={h}
        className="rounded-md object-cover w-full h-full"
        onError={() => setFailedUrls((sources) => [...sources, effectiveUrl])}
        unoptimized
      />
    </div>
  );
}
