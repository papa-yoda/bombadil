"use client";

import { Database } from "lucide-react";
import { useState, type ReactNode } from "react";
import ServerFolderBrowser from "./ServerFolderBrowser";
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

  const saveError = useSettingsSave("20-calibre-folder", {
    label: name, dirty, busy: busy || flow !== null, editing: flow !== null && selection !== null,
    validate: async () => {
      if (!enabled && (!folderChanged || !effectiveFolder)) return;
      const result = await checkIntegrationFolder(id, folder);
      if (!result.readable) throw new Error("Choose a readable Calibre library containing metadata.db.");
    },
    save: async () => {
      const updated = await saveIntegration(id, folder, enabled);
      setSettings(updated);
      setEnabled(updated.enabled);
      setFolder(updated.folder);
      await onSaved?.();
    },
    discard: () => {
      setEnabled(settings.enabled);
      setFolder(settings.folder);
      setError("");
    },
  });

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
        footer={!enabled && saveError && <p role="alert" className="px-4 pb-3 text-sm text-destructive">{saveError}</p>}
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
            {dirty && <p className="text-sm text-muted-foreground">Select Save settings to apply the Calibre library changes.</p>}
            <Button type="button" variant="outline" onClick={() => start("change")}>Choose database</Button>
            {folderChanged && <Button type="button" variant="ghost" onClick={() => setFolder(settings.folder)}>Cancel folder change</Button>}
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            {typeof children === "function" ? children(Boolean(effectiveFolder)) : children}
          </>
        )}
      </FeatureCard>
      {flow && (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setFlow(null); }}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
            <DialogHeader className="pr-8 text-left">
              <DialogTitle>{flow === "setup" ? "Set up Calibre library" : "Change Calibre database"}</DialogTitle>
              <DialogDescription>Browse for metadata.db. Applying your selection adds it to the changes in Save settings.</DialogDescription>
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
              <ServerFolderBrowser id="calibre-database-path" placeholder="/path/to/metadata.db"
                location={location} path={path} setPath={setPath} busy={busy} onBrowse={browse}
                onGo={next => browse(next, next.endsWith("/metadata.db"))}
                action={location?.directory && <Button type="button" size="sm" variant="outline" disabled={busy}
                  onClick={() => { const dir = location.directory; if (dir) void run(async () => setResults(await findLibraries(dir))); }}>
                  Find libraries</Button>}
                entry={location?.database && <Button type="button" variant="secondary" disabled={busy}
                  onClick={() => select(location.directory)}><Database aria-hidden="true" /> metadata.db</Button>}
                defaultAction={!location?.directory && settings.deployment_folder && <Button type="button" size="sm"
                  variant="outline" disabled={busy} onClick={() => select(null)}>Use deployment database</Button>}
                empty="No folders or metadata.db here." results={results} noMatches="No libraries found."
                onMatch={database => browse(database, true)} />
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
                    <Button type="button" onClick={finish}>Apply to draft</Button>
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
