"use client";

import { Star } from "lucide-react";

interface Props {
  value: number | null;
  onChange?: (rating: number | null) => void;
  readonly?: boolean;
  size?: number;
}

export default function RatingStars({ value, onChange, readonly = false, size = 16 }: Props) {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          disabled={readonly}
          onClick={() => onChange?.(value === star ? null : star)}
          aria-label={readonly ? `${star} star${star > 1 ? "s" : ""}` : `Rate ${star} star${star > 1 ? "s" : ""}`}
          className={readonly ? "cursor-default" : "cursor-pointer hover:scale-110 transition-transform"}
        >
          <Star
            size={size}
            className={
              value !== null && star <= value
                ? "fill-amber-400 text-amber-400"
                : "fill-transparent text-[hsl(var(--muted-foreground))]/30"
            }
          />
        </button>
      ))}
    </div>
  );
}
