import type { SVGProps } from "react";

/** Reading Trail: an open book with a path cut through its pages. */
export function ReadingTrailMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 128 112" fill="none" aria-hidden="true" {...props}>
      <path d="M64 3c3 12 5 14 17 17-12 3-14 5-17 17-3-12-5-14-17-17C59 17 61 15 64 3Z" fill="hsl(var(--brand-star))" />
      <path d="M13 39C30 30 48 33 62 44c-8 1-16 4-15 8 1 6 22 7 22 15 0 8-17 14-25 24-13-5-25-6-41-3L13 39Zm54 5c16-11 34-14 48-5l10 49c-15-3-27-3-46 3 9-8 12-15 8-21-5-8-23-10-24-15-1-4 10-8 15-9l-11-2Z" fill="hsl(var(--brand-ink))" />
      <path d="M4 91c20-4 39 1 60 12 21-11 40-16 60-12l2 9c-22-4-41 0-62 10-21-10-40-14-62-10l2-9Z" fill="hsl(var(--brand-ink))" />
    </svg>
  );
}
