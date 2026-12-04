"use client";

import { Pencil, ScanSearch } from "lucide-react";
import { useState, type ReactNode } from "react";
import ServerFolderBrowser from "./ServerFolderBrowser";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  browseLibrary, checkIntegrationFolder, findLibraries, saveIntegration,
  type IntegrationId, type IntegrationSettings, type LibraryLocation,
} from "@/lib/api";
import { useSettingsSave } from "./SettingsSave";
import FeatureCard from "./FeatureCard";
import InfoTip from "./InfoTip";

interface Props {
  id: IntegrationId;
  name: string;
  connection: string;
  description: string;
  disabledDescription: string;
  initialSettings: IntegrationSettings;
  onSaved?: (settings: IntegrationSettings) => Promise<void>;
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
  const [scanNotice, setScanNotice] = useState("");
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
    setScanNotice("");
    return run(async () => {
      const found = await browseLibrary(next);
      if (selectDatabase && found.database) {
        await stageSelection(found.directory);
        return;
      }
      setLocation(found);
      setPath(found.directory ?? "");
    });
  }

  function start(next: "setup" | "change") {
    setFlow(next);
    setLocation(null);
    setPath("");
    browse();
  }

  async function validateSelection(next: string | null) {
    const result = await checkIntegrationFolder(id, next);
    if (!result.readable) throw new Error("Cannot read this metadata.db as a Calibre library.");
    if (!result.writable) throw new Error("Bombadil needs write access to both metadata.db and its library folder.");
  }

  async function stageSelection(next: string | null) {
    await validateSelection(next);
    setFolder(next);
    if (flow === "setup") setEnabled(true);
    setFlow(null);
  }

  function select(next: string | null) {
    void run(() => stageSelection(next));
  }

  function scan(directory: string) {
    setScanNotice("");
    void run(async () => {
      const { matches, limited } = await findLibraries(directory);
      const [database] = matches;
      if (database) {
        await stageSelection(database.slice(0, -"/metadata.db".length) || "/");
      } else {
        setScanNotice(limited ? "Scan limit reached. Try a smaller folder." : "No Calibre libraries found.");
      }
    });
  }

  const saveError = useSettingsSave("20-calibre-folder", {
    label: name, dirty, busy: busy || flow !== null,
    validate: async () => {
      if (!enabled && (!folderChanged || !effectiveFolder)) return;
      await validateSelection(folder);
    },
    save: async () => {
      const updated = await saveIntegration(id, folder, enabled);
      setSettings(updated);
      setEnabled(updated.enabled);
      setFolder(updated.folder);
      await onSaved?.(updated);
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
              <div className="flex items-center gap-1">
                <p className="min-w-0 break-all text-muted-foreground">{effectiveFolder ?? "No folder configured"}</p>
                <Button type="button" variant="ghost" size="icon" className="shrink-0 text-muted-foreground"
                  aria-label="Edit Calibre database" title="Edit Calibre database" onClick={() => start("change")}>
                  <Pencil aria-hidden="true" />
                </Button>
              </div>
            </div>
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
              <DialogDescription>Choose a metadata.db file in a Calibre library that Bombadil can read and write.</DialogDescription>
            </DialogHeader>
            <ServerFolderBrowser id="calibre-database-path" placeholder="/path/to/metadata.db"
              location={location} path={path} setPath={setPath} busy={busy} onBrowse={browse}
              onGo={next => browse(next, next.endsWith("/metadata.db"))}
              action={location?.directory && (
                <div className="flex items-center gap-1">
                  {scanNotice && <InfoTip label="scan result">{scanNotice}</InfoTip>}
                  <span role="status" className="sr-only">{scanNotice}</span>
                  <Button type="button" size="sm" variant="outline" disabled={busy}
                    onClick={() => { if (location.directory) scan(location.directory); }}>
                    <ScanSearch aria-hidden="true" /> Scan
                  </Button>
                </div>
              )}
              onSelectDatabase={select}
              defaultAction={!location?.directory && settings.deployment_folder && <Button type="button" size="sm"
                variant="outline" disabled={busy} onClick={() => select(null)}>Use deployment database</Button>}
              empty="No folders or metadata.db here." />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setFlow(null)}>Cancel</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
