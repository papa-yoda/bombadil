import { useState, type ReactNode } from "react";
import { CornerLeftUp, Database, Folder, LoaderCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { LibraryLocation } from "@/lib/api";

type Props = {
  id: string; placeholder: string; empty: string;
  location: LibraryLocation | null;
  path: string; setPath: (path: string) => void; busy: boolean;
  onBrowse: (path?: string) => Promise<void>; onGo: (path: string) => void;
  onSelectDatabase: (directory: string | null) => void;
  action?: ReactNode; defaultAction?: ReactNode;
};

export default function ServerFolderBrowser({
  id, placeholder, empty, location, path, setPath, busy, onBrowse, onGo,
  action, onSelectDatabase, defaultAction,
}: Props) {
  const [openingDirectory, setOpeningDirectory] = useState<string | null>(null);
  const entries = [
    ...(location?.directories ?? []),
    ...(location?.database ? [location.database] : []),
  ];

  async function openDirectory(directory: string) {
    setOpeningDirectory(directory);
    try {
      await onBrowse(directory);
    } finally {
      setOpeningDirectory(null);
    }
  }

  return (
    <div className="space-y-3">
      <form className="space-y-1" onSubmit={(event) => {
        event.preventDefault();
        const next = path.trim().replace(/\/+$/, "") || "/";
        if (path.trim()) onGo(next);
      }}>
        <label htmlFor={id} className="text-sm font-medium">Server path</label>
        <div className="flex gap-2">
          <Input id={id} className="min-w-0" placeholder={placeholder}
            value={path} onChange={(event) => setPath(event.target.value)} disabled={busy} />
          <Button type="submit" variant="outline" disabled={busy || !path.trim()}>Go</Button>
        </div>
      </form>
      <div className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {location?.directory ? (
            <Button type="button" size="icon" variant="ghost" disabled={busy}
              aria-label={location.parent ? "Go to parent folder" : "Back to locations"}
              onClick={() => onBrowse(location.parent ?? undefined)}>
              <CornerLeftUp aria-hidden="true" />
            </Button>
          ) : <p className="text-sm font-medium">Locations</p>}
          {action}
        </div>
        {entries.length > 0 && (
          <ul className="max-h-40 divide-y overflow-y-auto">
            {entries.map((entry) => {
              const isDatabase = entry === location?.database;
              const Icon = isDatabase ? Database : Folder;
              const isOpening = entry === openingDirectory;
              return (
                <li key={entry}>
                  <button type="button" disabled={busy}
                    className="flex min-h-10 w-full items-center gap-2 break-all rounded-sm px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    onClick={() => isDatabase ? onSelectDatabase(location.directory) : void openDirectory(entry)}>
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    {location?.directory ? entry.split("/").at(-1) : entry}
                    {isOpening && <LoaderCircle aria-hidden="true" className="size-[0.875em] shrink-0 text-muted-foreground motion-safe:animate-spin" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!busy && entries.length === 0 && (
          <p className="text-sm text-muted-foreground">{location?.directory
            ? empty
            : "No configured locations are available. Enter a server path to continue."}</p>
        )}
        {defaultAction}
      </div>
      {openingDirectory ? <p role="status" className="sr-only">Opening folder…</p>
        : busy && <p role="status" className="text-sm text-muted-foreground">Working…</p>}
    </div>
  );
}
