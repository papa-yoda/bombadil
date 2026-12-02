import type { ReactNode } from "react";
import { Folder } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { LibraryLocation } from "@/lib/api";

type Props = {
  id: string; placeholder: string; empty: string; noMatches: string;
  location: Pick<LibraryLocation, "directory" | "parent" | "directories"> | null;
  path: string; setPath: (path: string) => void; busy: boolean;
  onBrowse: (path?: string) => void; onGo: (path: string) => void; onMatch: (path: string) => void;
  action?: ReactNode; entry?: ReactNode; defaultAction?: ReactNode; search?: ReactNode;
  results: { matches: string[]; limited: boolean } | null;
};

export default function ServerFolderBrowser({
  id, placeholder, empty, noMatches, location, path, setPath, busy, onBrowse, onGo,
  onMatch, action, entry, defaultAction, search, results,
}: Props) {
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
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {location?.directory && <Button type="button" size="sm" variant="ghost" disabled={busy}
              onClick={() => onBrowse(location.parent ?? undefined)}>Up</Button>}
            <p className="min-w-0 break-all text-sm font-medium">{location?.directory ?? "Locations"}</p>
          </div>
          {action}
        </div>
        {entry}
        {!!location?.directories.length && (
          <ul className="max-h-40 divide-y overflow-y-auto">
            {location.directories.map((directory) => (
              <li key={directory}>
                <button type="button" disabled={busy}
                  className="flex min-h-10 w-full items-center gap-2 break-all rounded-sm px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={() => onBrowse(directory)}>
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  {location.directory ? directory.split("/").at(-1) : directory}
                </button>
              </li>
            ))}
          </ul>
        )}
        {!busy && !location?.directories.length && !entry && (
          <p className="text-sm text-muted-foreground">{location?.directory
            ? empty
            : "No configured locations are available. Enter a server path to continue."}</p>
        )}
        {defaultAction}
      </div>
      {search}
      {results && (
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Search results</p>
          <ul className="max-h-36 divide-y overflow-y-auto">
            {results.matches.map((match) => (
              <li key={match}>
                <button type="button" disabled={busy}
                  className="min-h-10 w-full break-all rounded-sm px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={() => onMatch(match)}>{match}</button>
              </li>
            ))}
          </ul>
          {!results.matches.length && <p className="text-sm text-muted-foreground">{noMatches}</p>}
          {results.limited && <p className="text-sm text-muted-foreground">Search a smaller folder to narrow the results.</p>}
        </div>
      )}
      {busy && <p role="status" className="text-sm text-muted-foreground">Working…</p>}
    </div>
  );
}
