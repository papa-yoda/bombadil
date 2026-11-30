"use client";

import { Database, Folder } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  browseLibrary, checkIntegrationFolder, findLibraries, saveIntegration,
  type IntegrationFolderAccess, type IntegrationId, type IntegrationSettings, type LibraryLocation,
} from "@/lib/api";
import { useSettingsSave } from "./SettingsSave";
import FeatureCard from "./FeatureCard";

interface Props {
  id: IntegrationId;
  name: string;
  connection: string;
  description: string;
  disabledDescription: string;
  initialSettings: IntegrationSettings;
  onSaved?: () => Promise<void>;
  children?: ReactNode | ((validFolder: boolean) => ReactNode);
}

export default function IntegrationCard({
  id, name, connection, description, disabledDescription, initialSettings, onSaved, children,
}: Props) {
  const [settings, setSettings] = useState(initialSettings);
  const [enabled, setEnabled] = useState(initialSettings.enabled);
  const [folder, setFolder] = useState(initialSettings.folder);
  const [flow, setFlow] = useState<"setup" | "change" | null>(null);
  const [location, setLocation] = useState<LibraryLocation | null>(null);
  const [path, setPath] = useState("");
  const [results, setResults] = useState<Awaited<ReturnType<typeof findLibraries>> | null>(null);
  const [selection, setSelection] = useState<{ folder: string | null } | null>(null);
  const [access, setAccess] = useState<IntegrationFolderAccess | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folderChanged = folder !== settings.folder;
  const dirty = folderChanged || enabled !== settings.enabled;
  const effectiveFolder = folder ?? settings.deployment_folder;
  const needsSetup = !enabled && !settings.configured && !folderChanged;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check this Calibre library.");
    } finally {
      setBusy(false);
    }
  }

  function browse(next?: string, selectDatabase = false) {
    void run(async () => {
      const found = await browseLibrary(next);
      setLocation(found);
      setPath(found.directory ?? "");
      setResults(null);
      if (selectDatabase && found.database) select(found.directory);
    });
  }

  function start(next: "setup" | "change") {
    setFlow(next);
    setSelection(null);
    setAccess(null);
    setLocation(null);
    setPath("");
    setResults(null);
    browse();
  }

  function select(next: string | null) {
    setSelection({ folder: next });
    setAccess(null);
    setError("");
  }

  function finish() {
    if (!selection || !access?.readable) return;
    setFolder(selection.folder);
    if (flow === "setup") setEnabled(true);
    setFlow(null);
  }

  useSettingsSave("20-calibre-folder", dirty, busy || flow !== null, async () => {
    const updated = await saveIntegration(id, folder, enabled);
    setSettings(updated);
    setEnabled(updated.enabled);
    setFolder(updated.folder);
    await onSaved?.();
  });
  useSettingsSave("21-calibre-wizard", flow !== null && selection !== null, false, async () => {});

  return (
    <>
      <FeatureCard
        id={id}
        title={name}
        description={description}
        info={`${connection}. ${disabledDescription}`}
        actions={needsSetup && <Button type="button" size="sm" variant="outline"
          aria-label={`Set up ${name}`} onClick={() => start("setup")}>Set up</Button>}
        toggle={needsSetup ? undefined : { checked: enabled, disabled: busy, onChange: setEnabled }}
      >
        {enabled && (
          <>
            <div className="min-w-0 space-y-1 text-sm">
              <p className="font-medium">{folderChanged ? "Selected folder" : "Effective folder"}</p>
              <p className="break-all text-muted-foreground">{effectiveFolder ?? "No folder configured"}</p>
              {effectiveFolder && (
                <p className="text-sm text-muted-foreground">{folder === null ? "Deployment default" : folderChanged ? "Unsaved selection" : "Saved selection"}</p>
              )}
            </div>
            <Button type="button" variant="outline" onClick={() => start("change")}>Choose database</Button>
            {folderChanged && <Button type="button" variant="ghost" onClick={() => setFolder(settings.folder)}>Cancel folder change</Button>}
            {typeof children === "function" ? children(Boolean(effectiveFolder)) : children}
          </>
        )}
      </FeatureCard>
      {flow && (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setFlow(null); }}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
            <DialogHeader className="pr-8 text-left">
              <DialogTitle>{flow === "setup" ? "Set up Calibre library" : "Change Calibre database"}</DialogTitle>
              <DialogDescription>Browse the Bombadil server or enter the absolute path to metadata.db.</DialogDescription>
            </DialogHeader>
            {selection ? (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <p className="font-medium">Selected database</p>
                <p className="break-all text-muted-foreground">{(selection.folder ?? settings.deployment_folder)?.replace(/\/$/, "")}/metadata.db</p>
                {access?.readable && <p role="status">
                  Library verified. {access.writable ? "The library is writable." : "This library has read-only access."}
                </p>}
              </div>
            ) : (
              <div className="space-y-3">
                <form className="space-y-1" onSubmit={(event) => {
                  event.preventDefault();
                  const next = path.trim().replace(/\/+$/, "") || "/";
                  if (path.trim()) browse(next, next.endsWith("/metadata.db"));
                }}>
                  <label htmlFor="calibre-database-path" className="text-sm font-medium">Server path</label>
                  <div className="flex gap-2">
                    <Input id="calibre-database-path" className="min-w-0" placeholder="/path/to/metadata.db"
                      value={path} onChange={(event) => setPath(event.target.value)} disabled={busy} />
                    <Button type="submit" variant="outline" disabled={busy || !path.trim()}>Go</Button>
                  </div>
                </form>
                <div className="space-y-2 rounded-md border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {location?.directory && <Button type="button" size="sm" variant="ghost" disabled={busy}
                        onClick={() => browse(location.parent ?? undefined)}>Up</Button>}
                      <p className="min-w-0 break-all text-sm font-medium">{location?.directory ?? "Locations"}</p>
                    </div>
                    {location?.directory && <Button type="button" size="sm" variant="outline" disabled={busy}
                      onClick={() => {
                        const directory = location.directory;
                        if (directory) void run(async () => { setResults(await findLibraries(directory)); });
                      }}>Find libraries</Button>}
                  </div>
                  {location?.database && <Button type="button" variant="secondary" disabled={busy}
                    onClick={() => select(location.directory)}><Database aria-hidden="true" /> metadata.db</Button>}
                  {!!location?.directories.length && (
                    <ul className="max-h-40 divide-y overflow-y-auto">
                      {location.directories.map((directory) => (
                        <li key={directory}>
                          <button type="button" disabled={busy}
                            className="flex min-h-10 w-full items-center gap-2 break-all rounded-sm px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                            onClick={() => browse(directory)}>
                            <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                            {location.directory ? directory.split("/").at(-1) : directory}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!busy && !location?.directories.length && !location?.database && (
                    <p className="text-sm text-muted-foreground">{location?.directory
                      ? "No folders or metadata.db here."
                      : "No configured locations are available. Enter a server path to continue."}</p>
                  )}
                  {!location?.directory && settings.deployment_folder && (
                    <Button type="button" size="sm" variant="outline" disabled={busy}
                      onClick={() => select(null)}>Use deployment database</Button>
                  )}
                </div>
                {results && (
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm font-medium">Search results</p>
                    <ul className="max-h-36 divide-y overflow-y-auto">
                      {results.matches.map((database) => (
                        <li key={database}>
                          <button type="button" disabled={busy}
                            className="min-h-10 w-full break-all rounded-sm px-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                            onClick={() => browse(database, true)}>{database}</button>
                        </li>
                      ))}
                    </ul>
                    {!results.matches.length && <p className="text-sm text-muted-foreground">No libraries found.</p>}
                    {results.limited && <p className="text-sm text-muted-foreground">Search a smaller folder to narrow the results.</p>}
                  </div>
                )}
                {busy && <p role="status" className="text-sm text-muted-foreground">Working…</p>}
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setFlow(null)}>Cancel</Button>
              {selection && (
                <>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => {
                    setSelection(null);
                    setError("");
                  }}>Change database</Button>
                  {access?.readable ? (
                    <Button type="button" onClick={finish}>{flow === "setup" ? "Finish setup" : "Apply database"}</Button>
                  ) : (
                    <Button type="button" disabled={busy} onClick={() => void run(async () => {
                      const result = await checkIntegrationFolder(id, selection.folder);
                      if (!result.readable) throw new Error("This metadata.db could not be read as a Calibre library.");
                      setAccess(result);
                    })}>{busy ? "Checking…" : "Check access"}</Button>
                  )}
                </>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
