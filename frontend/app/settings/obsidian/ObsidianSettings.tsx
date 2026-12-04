"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import FeatureSwitch from "../_components/FeatureSwitch";
import FeatureCard from "../_components/FeatureCard";
import { useSettingsSave } from "../_components/SettingsSave";

type Config = {
  enabled: boolean;
  root_folder: string;
  automated: boolean;
  add_stable_id: boolean;
  stable_id_format: "obsidian" | "logseq";
};
type SyncState = { config: Config; synced_at: string | null; errors: string[]; successful_paths: string[] };

class ExportRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(action = "", method = "GET", config?: Config, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/obsidian/settings" + action, {
    method, signal,
    headers: config ? { "Content-Type": "application/json" } : undefined,
    body: config ? JSON.stringify(config) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ExportRequestError(response.status,
      typeof data?.detail === "string" ? data.detail : "Could not update Markdown export settings.");
  }
  if (data === null) throw new Error("Could not read the Markdown export response.");
  return data;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not update Markdown export settings.";
}

const example = "/Data/Highlights";

function ExportFolderField({ id, value, change, error }: { id: string; value: string; change: (text: string) => void; error: string }) {
  return <div className="min-w-0 space-y-1">
    <label className="block space-y-1 text-sm font-medium">
      <span>Export folder</span>
      <Input id={id} value={value} placeholder={example} maxLength={4096} aria-invalid={!!error}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`} onChange={event => change(event.target.value)} />
    </label>
    <p id={`${id}-help`} className="text-xs text-muted-foreground">
      Absolute path on the Bombadil server. Each book is saved as Author/Book Title.md.
    </p>
    {error && <p id={`${id}-error`} role="alert" className="wrap-anywhere text-sm text-destructive">{error}</p>}
  </div>;
}

export default function ObsidianSettings() {
  const [saved, setSaved] = useState<SyncState>();
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [validation, setValidation] = useState<{ config: Config; error?: string }>();
  const [setup, setSetup] = useState<string | null>(null);
  const [setupError, setSetupError] = useState("");
  const [setupSaved, setSetupSaved] = useState(false);
  const dirty = JSON.stringify(saved?.config) !== JSON.stringify(config);
  const needsValidation = !!config && (config.enabled ||
    (!!config.root_folder && config.root_folder !== saved?.config.root_folder));
  const validationError = validation && validation.config === config ? validation.error ?? "" : "";
  const errors = saved?.errors ?? [];
  const successfulPaths = saved?.successful_paths ?? [];

  useEffect(() => {
    const controller = new AbortController();
    request<SyncState>("", "GET", undefined, controller.signal).then((state) => {
      setSaved(state);
      setConfig(state.config);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(message(err));
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      request<SyncState>("", "GET", undefined, controller.signal).then(({ synced_at, errors, successful_paths }) => {
        if (controller.signal.aborted) return;
        setSaved((current) => {
          if (!current || (current.synced_at && (!synced_at || current.synced_at > synced_at))) return current;
          return { ...current, synced_at, errors, successful_paths };
        });
      }).catch(() => undefined);
    };
    if (statusOpen) refresh();
    const interval = window.setInterval(refresh, 15000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [statusOpen]);

  useEffect(() => {
    if (!config || !dirty || !needsValidation) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<boolean>("/validate", "POST", config, controller.signal).then(() => {
        if (controller.signal.aborted) return;
        setValidation({ config });
      }).catch((err) => {
        if (!controller.signal.aborted) {
          const error = err instanceof ExportRequestError && err.status === 422 ? err.message : undefined;
          setValidation({ config, error });
        }
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [config, dirty, needsValidation]);

  async function persist(next: Config) {
    const state = await request<SyncState>("", "PUT", next);
    setSaved(state);
    setConfig(state.config);
    setError("");
  }

  const saveError = useSettingsSave("obsidian", {
    label: "Markdown export", dirty, busy: busy || setup !== null,
    editing: setup !== null && setup.length > 0,
    blocker: dirty && needsValidation
      ? validationError || (validation?.config !== config ? "Checking the export folder…" : undefined)
      : undefined,
    validate: async () => {
      if (!needsValidation) return;
      try {
        await request<boolean>("/validate", "POST", config);
      } catch (err) {
        if (config && err instanceof ExportRequestError && err.status === 422) {
          setValidation({ config, error: err.message });
        }
        throw err;
      }
    },
    save: async () => { if (config) await persist(config); },
    discard: () => {
      setConfig(saved?.config);
      setValidation(undefined);
    },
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
        <DialogDescription>Choose an export folder on the Bombadil server. Saving here turns on Markdown export immediately.</DialogDescription>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          if (setup === null || busy) return;
          setBusy(true);
          try {
            const next = { ...(saved?.config ?? config), enabled: true, root_folder: setup };
            await request<boolean>("/validate", "POST", next);
            const state = await request<SyncState>("", "PUT", next);
            setSaved(state);
            setConfig({ ...config, enabled: state.config.enabled, root_folder: state.config.root_folder });
            setError("");
            setSetupSaved(true);
            setSetup(null);
          } catch (err) {
            setSetupError(message(err));
          } finally {
            setBusy(false);
          }
        }}>
          <ExportFolderField id="markdown-setup-folder" value={setup ?? ""} change={text => { setSetup(text); setSetupError(""); }} error={setupError} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setSetup(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save export settings now"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <FeatureCard
      id="obsidian"
      title="Markdown files"
      description="Write highlights and quotes to Markdown notes."
      footer={!config.enabled && saveError && <p role="alert" className="px-4 pb-3 text-sm text-destructive">{saveError}</p>}
      toggle={{ checked: config.enabled, disabled: busy, onChange: enabled => {
        setSetupSaved(false);
        if (enabled && !config.root_folder) {
          setSetup("");
          setSetupError("");
        } else {
          setConfig({ ...config, enabled, root_folder: enabled ? config.root_folder : saved?.config.root_folder ?? "" });
        }
      } }}
    >
      {setupSaved && <p role="status" className="text-sm">Markdown export is enabled and the folder is saved.</p>}
      <ExportFolderField id="markdown-export-folder" value={config.root_folder} error={validationError || saveError || ""} change={root_folder => {
        setSetupSaved(false);
        setConfig({ ...config, root_folder });
      }} />
      <div>
        <label className="flex items-center justify-between gap-2 text-sm font-medium">
          <span>Add stable ID</span>
          <select className="min-h-11 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
            value={config.add_stable_id ? config.stable_id_format : "off"} disabled={busy}
            onChange={(event) => {
              const value = event.target.value;
              setConfig({
                ...config,
                add_stable_id: value !== "off",
                stable_id_format: value === "off" ? saved?.config.stable_id_format ?? config.stable_id_format
                  : value === "logseq" ? "logseq" : "obsidian",
              });
            }}>
            <option value="off">Off</option>
            <option value="obsidian">Obsidian format</option>
            <option value="logseq">Logseq format</option>
          </select>
        </label>
        <div role="status" className="has-[p]:mt-2">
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
      <div id="obsidian-sync" className="space-y-2 border-t pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">Automated sync</span>
            <FeatureSwitch label="Automated sync" checked={config.automated} disabled={busy}
              onChange={automated => setConfig({ ...config, automated })} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11 shrink-0 px-2" disabled={dirty || busy || !saved?.config.enabled}
              onClick={() => void syncNow()}>{busy ? "Syncing…" : "Sync now"}</Button>
            <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
              <DialogTrigger asChild>
                <Button type="button" variant="outline" className="min-h-11 px-2">
                  Sync status {errors.length > 0 && <span className="text-destructive">· {errors.length} {errors.length === 1 ? "issue" : "issues"}</span>}
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[80dvh] overflow-y-auto">
                <DialogTitle>Markdown sync status</DialogTitle>
                <DialogDescription>
                  {saved?.synced_at ? <>Last attempt <time dateTime={saved.synced_at}>{new Date(saved.synced_at).toLocaleString()}</time></> : "No sync yet"}
                </DialogDescription>
                {errors.length > 0 && <ul aria-label="Sync errors" className="divide-y text-sm text-destructive [overflow-wrap:anywhere]">
                  {errors.map(item => <li key={item} className="py-2">{item}</li>)}
                </ul>}
                <details className="border-t pt-3 text-sm">
                  <summary className="cursor-pointer font-medium">{successfulPaths.length} successful</summary>
                  {successfulPaths.length > 0 ? (
                    <ul className="mt-2 divide-y text-muted-foreground [overflow-wrap:anywhere]">
                      {successfulPaths.map(path => <li key={path} className="py-2">{path}</li>)}
                    </ul>
                  ) : <p className="mt-2 text-muted-foreground">No successful syncs yet.</p>}
                </details>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </FeatureCard>
    </>
  );
}
