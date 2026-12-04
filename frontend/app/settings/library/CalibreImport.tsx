"use client";

import { useEffect, useRef, useState } from "react";
import InfoTip from "../_components/InfoTip";
import { Button } from "@/components/ui/button";
import {
  importCalibreEbook, previewCalibreImport,
  type CalibreImportPreview,
} from "@/lib/api";

function fileSize(bytes: number) {
  if (bytes === 0) return "0 MB";
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1_000_000)} MB`;
}

export default function CalibreImport({ onSwitch }: { onSwitch: (allowUnavailable: boolean) => void }) {
  const [preview, setPreview] = useState<CalibreImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [failures, setFailures] = useState<Record<number, string>>({});
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const pending = preview?.books.filter((book) => book.status === "ready") ?? [];
  const unavailable = preview?.books.some((book) => book.status === "missing" || book.unsupported_formats.length > 0) ?? false;
  const enoughSpace = !preview || preview.bytes_to_copy <= preview.bytes_available;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setProgress("");
    try {
      await action();
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : "Could not complete this action.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function refresh() {
    const updated = await previewCalibreImport();
    if (mounted.current) {
      setPreview(updated);
      setAcknowledged(false);
    }
  }

  async function copy() {
    const errors: Record<number, string> = {};
    setFailures(errors);
    for (const [index, book] of pending.entries()) {
      if (!mounted.current) return;
      setProgress(`Copying EPUB ${index + 1} of ${pending.length}…`);
      try {
        await importCalibreEbook(book.book_id);
      } catch (err) {
        errors[book.book_id] = err instanceof Error ? err.message : "Copy failed.";
      }
    }
    if (!mounted.current) return;
    setFailures({ ...errors });
    await refresh();
    if (mounted.current) setProgress(Object.keys(errors).length
      ? "Some files could not be copied. Review the errors and retry."
      : "EPUBs copied. Review the result before switching storage.");
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        <h4 className="font-medium">Switch to internal storage</h4>
        <InfoTip label="importing from Calibre">Copy EPUBs linked to existing books. Reading history stays attached and the original files stay in Calibre.</InfoTip>
      </div>
      <Button variant="outline" disabled={busy} onClick={() => void run(refresh)}>
        {preview ? "Refresh preview" : "Preview Calibre import"}
      </Button>
      {preview && (
        <>
          <p className="text-sm text-muted-foreground">
            {fileSize(preview.bytes_to_copy)} to copy · {fileSize(preview.bytes_available)} free
          </p>
          {preview.books.length ? (
            <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
              {preview.books.map((book) => (
                <li key={book.book_id} className="space-y-1 break-words p-3 text-sm">
                  <p className="font-medium">{book.title}</p>
                  <p className="text-muted-foreground">
                    {book.status === "ready" ? "Ready to copy" : book.status === "copied" ? "EPUB copied" : "No accessible EPUB"}
                    {book.unsupported_formats.length > 0 && ` · Stays in Calibre: ${book.unsupported_formats.join(", ")}`}
                  </p>
                  {failures[book.book_id] && book.status === "ready" && (
                    <p className="text-destructive">{failures[book.book_id]}</p>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No tracker books are linked to Calibre.</p>}
          {!enoughSpace && <p role="alert" className="text-sm text-destructive">Free more storage before copying these EPUBs.</p>}
          {unavailable && pending.length === 0 && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
              I understand that missing EPUBs and other formats won’t be available in internal storage.
            </label>
          )}
          {pending.length > 0 ? (
            <Button disabled={busy || !enoughSpace} onClick={() => void run(copy)}>
              {Object.keys(failures).length ? "Retry remaining EPUBs" : "Copy EPUBs"}
            </Button>
          ) : (
            <Button disabled={busy || (unavailable && !acknowledged)} onClick={() => onSwitch(acknowledged)}>
              Switch to internal storage
            </Button>
          )}
        </>
      )}
      {progress && <p role="status" className="text-sm text-muted-foreground">{progress}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
