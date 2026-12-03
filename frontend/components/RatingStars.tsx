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
    <div className="flex items-center gap-0.5" role={readonly ? "img" : "group"} aria-label={readonly ? (value == null ? "Unrated" : `${value} out of 5 stars`) : "Rating"}>
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = value !== null && star <= value;
        const icon = <Star aria-hidden="true" size={size} className={filled ? "fill-primary text-primary" : "text-muted-foreground"} />;
        return readonly ? <span key={star}>{icon}</span> : (
          <button
            key={star}
            type="button"
            aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
            aria-pressed={value === star}
            className="grid size-7 place-items-center rounded-sm focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:hover:scale-110"
            onClick={() => onChange?.(value === star ? null : star)}
          >
            {icon}
          </button>
        );
      })}
    </div>
  );
}
