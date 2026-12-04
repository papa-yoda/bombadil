import styles from "./BombadilLoading.module.css";

export default function BombadilLoading({ label = "Looking for your book…" }: { label?: string }) {
  return (
    <p role="status" className="flex flex-col items-center gap-2 py-3 text-center text-sm leading-snug text-muted-foreground">
      <svg aria-hidden="true" viewBox="0 0 48 52" className="size-14 shrink-0">
        <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 47c-4-3-10-4-16-2V26c6-2 12-1 16 2 4-3 10-4 16-2v19c-6-2-12-1-16 2Zm0 0V28" />
          <path d="M12 31c3-.5 5 0 8 1m-8 5c3-.5 5 0 8 1m8-6c3-1 5-1.5 8-1m-8 7c3-1 5-1.5 8-1" opacity=".55" />
          <path className={styles.page} d="M24 46V28c3-3 7-4 11-4v19c-4 0-8 1-11 3Z" />
        </g>
        <g fill="currentColor" className={styles.gold}>
          <circle className={styles.firstSpark} cx="14" cy="15" r="1" />
          <circle className={styles.secondSpark} cx="25" cy="9" r=".85" />
          <path className={styles.star} d="M24 6c.8 3.2 1.3 3.7 4.5 4.5-3.2.8-3.7 1.3-4.5 4.5-.8-3.2-1.3-3.7-4.5-4.5 3.2-.8 3.7-1.3 4.5-4.5Z" />
        </g>
      </svg>
      <span>{label}</span>
    </p>
  );
}
