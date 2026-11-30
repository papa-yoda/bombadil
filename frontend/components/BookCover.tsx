"use client";

import { BookOpen } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

interface Props {
  url: string | null;
  calibreCoverUrl?: string | null;
  title: string;
  size?: "sm" | "md" | "lg";
}

const SIZES = {
  sm: { w: 48, h: 64, cls: "w-12 h-16" },
  md: { w: 80, h: 112, cls: "w-20 h-28" },
  lg: { w: 128, h: 192, cls: "w-32 h-48" },
};

export default function BookCover({ url, calibreCoverUrl, title, size = "md" }: Props) {
  const [error, setError] = useState(false);
  const { w, h, cls } = SIZES[size];
  const effectiveUrl = (!url || error) && calibreCoverUrl ? calibreCoverUrl : url;

  if (!effectiveUrl || (error && !calibreCoverUrl)) {
    return (
      <div className={`${cls} rounded bg-[hsl(var(--muted))] flex items-center justify-center flex-shrink-0`}>
        <BookOpen className="text-[hsl(var(--muted-foreground))]/30" size={size === "sm" ? 20 : 32} />
      </div>
    );
  }

  return (
    <div className={`${cls} relative flex-shrink-0`}>
      <Image
        src={effectiveUrl}
        alt={`Cover of ${title}`}
        width={w}
        height={h}
        className="rounded object-cover w-full h-full"
        onError={() => setError(true)}
        unoptimized
      />
    </div>
  );
}
