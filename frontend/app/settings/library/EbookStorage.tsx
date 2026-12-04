"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getEbookStorage, setEbookStorage, type EbookStorageSettings } from "@/lib/api";
import InfoTip from "../_components/InfoTip";
import FolderIntegration from "../_components/FolderIntegration";
import { useSettingsSave } from "../_components/SettingsSave";
import CalibreImport from "./CalibreImport";

export default function EbookStorage() {
  const [settings, setSettings] = useState<EbookStorageSettings | null>(null);
  const [target, setTarget] = useState<{ backend: EbookStorageSettings["backend"]; allowUnavailable?: boolean } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getEbookStorage().then((result) => {
      if (active) setSettings(result);
    }).catch((err: Error) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, []);

  const saveError = useSettingsSave("30-storage", {
    label: "Ebook storage", dirty: target !== null,
    save: async () => {
      if (!target) return;
      setSettings(await setEbookStorage(target.backend, target.allowUnavailable));
      setTarget(null);
    },
    discard: () => setTarget(null),
  });

  if (!settings) return error
    ? <p role="alert" className="text-sm text-destructive">{error}</p>
    : <p role="status" className="text-sm text-muted-foreground">Loading ebook storage…</p>;

  const calibreActive = settings.backend === "calibre";
  const importControls = calibreActive && !target && (
    <CalibreImport onSwitch={(allowUnavailable) => setTarget({ backend: "builtin", allowUnavailable })} />
  );
  return (
    <div className="space-y-3">
      <FolderIntegration
        id="ebook-library"
        name="Calibre library"
        connection="Calibre"
        description="Connect an existing Calibre library."
        disabledDescription="Disabling keeps your Bombadil books and their Calibre links."
        onSaved={async () => {
          try { setSettings(await getEbookStorage()); }
          catch (err) { setError(err instanceof Error ? err.message : "Could not refresh file storage."); }
        }}
      >
        {(hasFolder) => (
          <>
            {settings.calibre_available && importControls}
            {!calibreActive && !target && (
              <div className="flex items-center gap-1">
                <Button variant="outline" disabled={!hasFolder || settings.has_stored_ebooks}
                  onClick={() => setTarget({ backend: "calibre" })}>
                  Use Calibre for storage
                </Button>
                {settings.has_stored_ebooks && <InfoTip label="switching storage">Bombadil storage stays active while it contains ebook files.</InfoTip>}
              </div>
            )}
          </>
        )}
      </FolderIntegration>
      {!settings.calibre_available && importControls && (
        <div className="rounded-lg border bg-card p-4">{importControls}</div>
      )}
      {target && (
        <div className="rounded-lg border bg-card px-4 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">Switch to {target.backend === "calibre" ? "Calibre" : "Bombadil"} storage on save.</p>
            <Button variant="ghost" size="sm" onClick={() => setTarget(null)}>Cancel switch</Button>
          </div>
          {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
