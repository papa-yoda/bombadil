"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import FeatureSwitch from "../_components/FeatureSwitch";
import FeatureCard from "../_components/FeatureCard";
import SettingsAccordion from "../_components/SettingsAccordion";
import { useSettingsSave } from "../_components/SettingsSave";

type Config = {
  enabled: boolean;
  root_folder: string;
  automated: boolean;
  add_stable_id: boolean;
  stable_id_format: "obsidian" | "logseq";
};
type SyncState = { config: Config; synced_at: string | null; errors: string[] };

async function request<T>(action = "", method = "GET", config?: Config, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/obsidian/settings" + action, {
    method, signal,
    headers: config ? { "Content-Type": "application/json" } : undefined,
    body: config ? JSON.stringify(config) : undefined,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(typeof data.detail === "string" ? data.detail : "Could not update Markdown export settings.");
  }
  return data;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not update Markdown export settings.";
}

const example = "/Data/Highlights";

function ExportFolderField({ value, change, error }: { value: string; change: (text: string) => void; error: string }) {
  return <div className="min-w-0 space-y-1">
    <label className="block space-y-1 text-sm font-medium">
      <span>Export folder</span>
      <Input value={value} placeholder={example} maxLength={4096} aria-invalid={!!error}
        aria-describedby="markdown-folder-help" onChange={event => change(event.target.value)} />
    </label>
    <p id="markdown-folder-help" className="text-xs text-muted-foreground">
      Absolute path on the Bombadil server. Each book is saved as Author/Book Title.md.
    </p>
    {error && <p role="alert" className="wrap-anywhere text-sm text-destructive">{error}</p>}
  </div>;
}

export default function ObsidianSettings() {
  const [saved, setSaved] = useState<SyncState>();
  const [config, setConfig] = useState<Config>();
  const [validationError, setValidationError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [validated, setValidated] = useState<Config>();
  const [setup, setSetup] = useState<string | null>(null);
  const [setupError, setSetupError] = useState("");
  const dirty = JSON.stringify(saved?.config) !== JSON.stringify(config);
  const needsValidation = !!config && (config.enabled ||
    (!!config.root_folder && config.root_folder !== saved?.config.root_folder));

  useEffect(() => {
    const controller = new AbortController();
    request<SyncState>("", "GET", undefined, controller.signal).then((state) => {
      setSaved(state);
      setConfig(state.config);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(message(err));
    });
    const interval = window.setInterval(() => {
      request<SyncState>("", "GET", undefined, controller.signal).then(setSaved).catch(() => undefined);
    }, 15000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!config || !needsValidation) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<boolean>("/validate", "POST", config, controller.signal).then(() => {
        if (controller.signal.aborted) return;
        setValidated(config);
        setValidationError("");
      }).catch((err) => {
        if (!controller.signal.aborted) {
          setValidationError(message(err));
        }
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [config, needsValidation]);

  async function persist(next: Config) {
    const state = await request<SyncState>("", "PUT", next);
    setSaved(state);
    setConfig(state.config);
    setError("");
  }

  useSettingsSave("obsidian", dirty, busy || !!(dirty && needsValidation && validated !== config), async () => {
    if (!config) return;
    try {
      await persist(config);
    } catch (err) {
      setValidationError(message(err));
      setValidated(undefined);
      throw err;
    }
  });

  if (!config) return (
    <FeatureCard id="obsidian" title="Markdown files">
      <p role={error ? "alert" : "status"} className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
        {error || "Loading Markdown export settings…"}
      </p>
    </FeatureCard>
  );

  async function syncNow() {
    setBusy(true);
    setError("");
    try {
      setSaved(await request<SyncState>("/sync", "POST"));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Dialog open={setup !== null} onOpenChange={open => { if (!open && !busy) setSetup(null); }}>
      <DialogContent>
        <DialogTitle>Set up Markdown files</DialogTitle>
        <DialogDescription>Choose an export folder on the Bombadil server.</DialogDescription>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          if (setup === null || busy) return;
          setBusy(true);
          try {
            await persist({ ...config, enabled: true, root_folder: setup });
            setSetup(null);
          } catch (err) {
            setSetupError(message(err));
          } finally {
            setBusy(false);
          }
        }}>
          <ExportFolderField value={setup ?? ""} change={text => { setSetup(text); setSetupError(""); }} error={setupError} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setSetup(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <FeatureCard
      id="obsidian"
      title="Markdown files"
      description="Write highlights and quotes to Markdown notes."
      toggle={{ checked: config.enabled, disabled: busy, onChange: enabled => {
        if (enabled && !config.root_folder) {
          setSetup("");
          setSetupError("");
        } else {
          setValidationError("");
          setConfig({ ...config, enabled, root_folder: enabled ? config.root_folder : saved?.config.root_folder ?? "" });
        }
      } }}
    >
      <ExportFolderField value={config.root_folder} error={validationError} change={root_folder => {
        setValidationError("");
        setConfig({ ...config, root_folder });
      }} />
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Add stable ID</span>
          <FeatureSwitch label="Add stable ID" checked={config.add_stable_id} disabled={busy}
            onChange={add_stable_id => setConfig({ ...config, add_stable_id })} />
        </div>
        {config.add_stable_id && <label className="flex flex-wrap items-center justify-between gap-3 text-sm font-medium">
          Block ID format
          <select className="rounded-md border border-input bg-background px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring"
            value={config.stable_id_format} disabled={busy}
            onChange={event => setConfig({
              ...config, stable_id_format: event.target.value === "logseq" ? "logseq" : "obsidian",
            })}>
            <option value="obsidian">Obsidian</option>
            <option value="logseq">Logseq</option>
          </select>
        </label>}
        <div role="status">
          {saved?.config.add_stable_id && (!config.add_stable_id ||
            config.stable_id_format !== saved.config.stable_id_format) ? (
            <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm">
              <strong>{config.add_stable_id ? "Changing block ID format" : "Removing block IDs"}</strong>
              <span className="block">On the next sync, existing {saved.config.stable_id_format === "logseq"
                ? "Logseq block references and embeds" : "Obsidian block links and embeds"} may stop working.</span>
            </p>
          ) : config.add_stable_id && config.stable_id_format === "obsidian" && !saved?.config.add_stable_id ? (
            <p className="text-sm text-muted-foreground">
              If you already linked to highlights, update those links and embeds to use Bombadil’s IDs after syncing.
            </p>
          ) : null}
        </div>
      </div>
      <SettingsAccordion id="obsidian-sync" title="Sync">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Automated</span>
          <FeatureSwitch label="Automated" checked={config.automated} disabled={busy}
            onChange={automated => setConfig({ ...config, automated })} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={dirty || busy || !saved?.config.enabled}
            onClick={() => void syncNow()}>{busy ? "Syncing…" : "Sync now"}</Button>
          <span role="status" className="text-sm text-muted-foreground">
            {saved?.synced_at ? `Last attempt ${new Date(saved.synced_at).toLocaleString()}` : "No sync yet"}
          </span>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!!saved?.errors.length && <ul role="alert" className="list-inside list-disc text-sm text-destructive">
          {saved.errors.map((item) => <li key={item}>{item}</li>)}
        </ul>}
      </SettingsAccordion>
    </FeatureCard>
    </>
  );
}
