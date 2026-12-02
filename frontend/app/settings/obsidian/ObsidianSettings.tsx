"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import FeatureSwitch from "../_components/FeatureSwitch";
import FeatureCard from "../_components/FeatureCard";
import SettingsAccordion from "../_components/SettingsAccordion";
import { useSettingsSave } from "../_components/SettingsSave";

const fields = {
  author: "Author",
  title: "Book Title",
  highlight_date: "Date highlighted",
  year_published: "Publication year",
  date_started: "Date started",
  date_finished: "Date finished",
} as const;

type Metadata = keyof typeof fields;
type Config = {
  enabled: boolean;
  filename_template: string;
  automated: boolean;
  headings: Metadata[];
};
type SyncState = { config: Config; synced_at: string | null; errors: string[] };

const options = Object.entries(fields) as [Metadata, string][];
const selectClass = "h-9 rounded-md border border-input bg-background px-3 text-sm";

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

const example = "/Data/Notes/{author}/{title}.md";

function TemplateField({ value, change, error }: { value: string; change: (text: string) => void; error: string }) {
  return <div className="min-w-0 space-y-1">
    <label className="block space-y-1 text-sm font-medium">
      <span>Markdown File Name</span>
      <Input value={value} placeholder={example} maxLength={4096} aria-invalid={!!error}
        aria-describedby="markdown-template-help" onChange={event => change(event.target.value)} />
    </label>
    <p id="markdown-template-help" className="text-xs text-muted-foreground">
      Supported fields are {options.map(([field]) => `{${field}}`).join(", ")}.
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
    if (!config?.enabled) return;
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
  }, [config]);

  async function persist(next: Config) {
    const state = await request<SyncState>("", "PUT", next);
    setSaved(state);
    setConfig(state.config);
    setError("");
  }

  useSettingsSave("obsidian", dirty, busy || !!(dirty && config?.enabled && validated !== config), async () => {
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

  const available = options.filter(([field]) => !config.headings.includes(field));
  return (
    <>
    <Dialog open={setup !== null} onOpenChange={open => { if (!open && !busy) setSetup(null); }}>
      <DialogContent>
        <DialogTitle>Set up Markdown files</DialogTitle>
        <DialogDescription>Enter a filename template on the Bombadil server.</DialogDescription>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          if (setup === null || busy) return;
          setBusy(true);
          try {
            await persist({ ...config, enabled: true, filename_template: setup });
            setSetup(null);
          } catch (err) {
            setSetupError(message(err));
          } finally {
            setBusy(false);
          }
        }}>
          <TemplateField value={setup ?? ""} change={text => { setSetup(text); setSetupError(""); }} error={setupError} />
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
        if (enabled && !saved?.config.filename_template) {
          setSetup("");
          setSetupError("");
        } else {
          setConfig({ ...config, enabled, filename_template: enabled ? config.filename_template : saved?.config.filename_template ?? "" });
        }
      } }}
    >
      <SettingsAccordion id="obsidian-layout" title="File name and headings" defaultOpen>
        <TemplateField value={config.filename_template} error={validationError} change={filename_template => {
          setValidationError("");
          setConfig({ ...config, filename_template });
        }} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Headings within each note</legend>
          {config.headings.length > 0 && <ol className="space-y-2">
            {config.headings.map((field, index) => (
              <li key={field} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-36">{fields[field]}</span>
                <Button type="button" size="sm" variant="outline" disabled={index === 0}
                  aria-label={`Move ${fields[field]} up`} onClick={() => {
                    const headings = [...config.headings];
                    [headings[index - 1], headings[index]] = [headings[index], headings[index - 1]];
                    setConfig({ ...config, headings });
                  }}>Move up</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${fields[field]}`}
                  onClick={() => setConfig({ ...config, headings: config.headings.filter((value) => value !== field) })}>
                  Remove
                </Button>
              </li>
            ))}
          </ol>}
          {config.headings.length < 5 && <select className={selectClass} aria-label="Add a heading" value=""
            onChange={(event) => setConfig({ ...config, headings: [...config.headings, event.target.value as Metadata] })}>
            <option value="" disabled>Add a heading</option>
            {available.map(([field, label]) => <option key={field} value={field}>{label}</option>)}
          </select>}
        </fieldset>
      </SettingsAccordion>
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
