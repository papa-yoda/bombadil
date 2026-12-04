"use client";

import { useState } from "react";
import { Star } from "lucide-react";

interface Props {
  value: number | null;
  onChange?: (rating: number | null) => void;
  readonly?: boolean;
  size?: number;
}

export default function RatingStars({ value, onChange, readonly = false, size = 16 }: Props) {
  const [hovered, setHovered] = useState<number | null>(null);
  const displayed = hovered ?? value;
  return (
    <div className="flex items-center gap-0.5" onPointerLeave={() => setHovered(null)} role={readonly ? "img" : "group"} aria-label={readonly ? (value == null ? "Unrated" : `${value} out of 5 stars`) : "Rating"}>
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = displayed !== null && star <= displayed;
        const icon = <Star aria-hidden="true" size={size} className={`${readonly ? "" : "motion-safe:transition-[color,fill,transform] motion-safe:duration-150 motion-safe:ease-out"} ${filled ? "fill-gold text-gold" : "fill-transparent text-muted-foreground"} ${hovered === star ? "motion-safe:-translate-y-0.5 motion-safe:scale-110" : ""}`} />;
        return readonly ? <span key={star}>{icon}</span> : (
          <button
            key={star}
            type="button"
            aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
            aria-pressed={value === star}
            className="grid size-7 place-items-center rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
            onPointerEnter={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setHovered(star); }}
            onClick={() => { setHovered(null); onChange?.(value === star ? null : star); }}
          >
            {icon}
          </button>
        );
      })}
    </div>
  );
}
