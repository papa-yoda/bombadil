"use client";

import { useRef, useState } from "react";
import { Star, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSettingsSave } from "@/app/settings/_components/SettingsSave";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import SearchablePicker from "@/components/ui/searchable-picker";
import {
  type ProviderDraft, getAiCapabilities, listAiModels, testAiProvider,
} from "@/lib/api";
import SettingsAccordion from "@/app/settings/_components/SettingsAccordion";
import FeatureSwitch from "@/app/settings/_components/FeatureSwitch";
import InfoTip from "@/app/settings/_components/InfoTip";
import type { AiCapabilities, AiProvider } from "@/lib/types";

const presets = {
  claude: { label: "Claude", protocol: "claude", base_url: "https://api.anthropic.com" },
  gemini: { label: "Gemini", protocol: "gemini", base_url: "https://generativelanguage.googleapis.com" },
  native: { label: "Ollama", protocol: "native", base_url: "" },
  openai: { label: "OpenAI", protocol: "responses", base_url: "https://api.openai.com" },
  custom: { label: "Custom", protocol: "compatible", base_url: "" },
} as const;

type Preset = keyof typeof presets;

const thinkingLabels: Record<string, string> = { xhigh: "Extra high", max: "Maximum" };
const modelSearchKey = (value: string) => value.toLowerCase();
const selectClass = "h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";

function presetFor(provider: AiProvider): Preset {
  switch (provider.protocol) {
    case "claude":
    case "gemini":
    case "native":
      return provider.protocol;
    case "responses":
      if (["https://api.openai.com", "https://api.openai.com/v1"].includes(provider.base_url)) return "openai";
  }
  return "custom";
}

function thinkingLabel(level: string) {
  return thinkingLabels[level] ?? level[0].toUpperCase() + level.slice(1);
}

export default function AiProviders({
  providers, activeId, ollamaUrl, onDefault, onSave, onRemove, disabled, enabled, onBusyChange,
}: {
  providers: AiProvider[];
  activeId: number | null;
  enabled: boolean;
  ollamaUrl: string;
  onDefault: (id: number) => void;
  onSave: (draft: ProviderDraft, enable: boolean) => Promise<void>;
  onRemove: (id: number) => void;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const editorTrigger = useRef<HTMLElement | null>(null);
  const [setup, setSetup] = useState(false);
  const [passedTest, setPassedTest] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [initialDraft, setInitialDraft] = useState<ProviderDraft | null>(null);
  const [preset, setPreset] = useState<Preset>("custom");
  const [models, setModels] = useState<string[]>([]);
  const [capabilities, setCapabilities] = useState<AiCapabilities | null>(null);
  const [pending, setPending] = useState("");
  const busy = Boolean(pending);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const saved = providers.find((provider) => provider.id === draft?.id);
  const hasSavedKey = saved?.key_configured
    && saved.protocol === draft?.protocol
    && saved.base_url === draft?.base_url.trim().replace(/\/+$/, "");
  const testInput = draft ? JSON.stringify({ ...draft, name: undefined, verify: undefined }) : null;
  const tested = passedTest !== null && passedTest === testInput;
  const editorDirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(initialDraft);
  useSettingsSave("05-provider-editor", {
    label: "Model provider", dirty: false, editing: editorDirty, busy: draft !== null,
  });

  function edit(provider?: AiProvider, enable = false) {
    setSetup(enable);
    setPassedTest(null);
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (provider) {
      const { key_configured, verified, capabilities: options, ...values } = provider;
      void key_configured;
      void verified;
      setDraft(values);
      setInitialDraft(values);
      setPreset(presetFor(provider));
      setCapabilities(options);
    } else {
      const initial: ProviderDraft = {
        name: "Ollama", protocol: "native", base_url: ollamaUrl, model: "",
        thinking_level: null, search_mode: "off", max_output_tokens: null,
      };
      setDraft(initial);
      setInitialDraft(initial);
      setPreset("native");
      setCapabilities(null);
    }
    setModels([]);
    setMessage("");
    setError("");
    setConfirmRemove(null);
  }

  async function run(work: () => Promise<string>, status = "Working…") {
    if (busy || disabled) return;
    setPending(status);
    onBusyChange(true);
    setError("");
    setMessage("");
    try {
      setMessage(await work());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the provider.");
    } finally {
      setPending("");
      onBusyChange(false);
    }
  }

  function selectPreset(next: Preset, current: ProviderDraft) {
    const choice = presets[next];
    setPreset(next);
    setDraft({
      ...current,
      name: !current.name.trim() || current.name === presets[preset].label ? choice.label : current.name,
      protocol: choice.protocol,
      base_url: next === "native" ? ollamaUrl : choice.base_url,
      model: "", api_key: undefined, clear_key: false,
      thinking_level: null, search_mode: "off", max_output_tokens: null,
    });
    setModels([]);
    setCapabilities(null);
    setError("");
    setMessage("");
  }

  const levels = capabilities?.thinking_levels ?? [];
  const modelChanged = !!saved && (saved.model !== draft?.model || saved.protocol !== draft?.protocol || saved.base_url !== draft?.base_url);
  const presetRequiresKey = ["claude", "gemini", "openai"].includes(preset);
  const validConnection = Boolean(draft?.base_url.trim() && (!presetRequiresKey || draft.api_key?.trim() || (hasSavedKey && !draft.clear_key)));
  async function selectModel(current: ProviderDraft, model: string) {
    const next = { ...current, model };
    setDraft(next);
    setCapabilities(null);
    if (validConnection) setCapabilities(await getAiCapabilities(next));
  }

  const restrictedThinking = Boolean(draft?.thinking_level && !levels.includes(draft.thinking_level)
    && (modelChanged || saved?.thinking_level !== draft.thinking_level));
  const invalidProviderSearch = draft?.search_mode === "provider" && !capabilities?.provider_search
    && (modelChanged || saved?.search_mode !== "provider");

  return (
    <>
      {enabled ? (
        <SettingsAccordion id="model-providers" title="Model providers">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 text-sm text-muted-foreground">
              <span>Star a provider to make it the default.</span>
              <InfoTip label="model providers">The default is used by prompts without an override.</InfoTip>
            </div>
            <Button type="button" variant="outline" onClick={() => edit()} disabled={busy || disabled}>Add provider</Button>
          </div>
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">Add a provider to use AI features.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {providers.map((provider) => {
                const isDefault = provider.id === activeId;
                const lastRequired = providers.length === 1;
                return (
                  <li key={provider.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-2 py-2">
                    <Button type="button" size="icon" variant="ghost" disabled={busy || disabled}
                      aria-label={`Set ${provider.name} as default provider`} aria-pressed={isDefault}
                      title={isDefault ? "Default provider" : "Set as default provider"} onClick={() => onDefault(provider.id)}>
                      <Star aria-hidden="true" className={isDefault ? "fill-current text-gold" : "text-muted-foreground"} />
                    </Button>
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-sm font-medium">{provider.name}</p>
                      <p className="break-words text-sm text-muted-foreground">
                        {provider.model} · Web search {provider.search_mode === "provider" ? "on" : "off"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button type="button" size="sm" variant="ghost" onClick={() => edit(provider)} disabled={busy || disabled}>Edit</Button>
                      <span title={lastRequired ? "Keep at least one provider while AI features are enabled." : undefined}>
                        <Button type="button" size="icon" variant="ghost" disabled={busy || disabled || lastRequired}
                          aria-label={`Remove ${provider.name}`} title={lastRequired ? undefined : `Remove ${provider.name}`}
                          onClick={() => setConfirmRemove(provider.id)}>
                          <Trash2 aria-hidden="true" className="text-muted-foreground" />
                        </Button>
                      </span>
                    </div>
                    {confirmRemove === provider.id && !lastRequired && (
                      <div className="col-span-3 flex flex-wrap justify-end gap-1">
                        <Button type="button" size="sm" variant="destructive" disabled={busy || disabled} onClick={() => {
                          onRemove(provider.id);
                          setConfirmRemove(null);
                        }}>Confirm removal</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRemove(null)} disabled={busy || disabled}>Cancel</Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </SettingsAccordion>
      ) : (
        <Button type="button" variant="outline" aria-label="Set up AI features" disabled={disabled}
          onClick={() => edit(providers.find((provider) => provider.id === activeId), true)}>Set up</Button>
      )}

      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open && !busy) setDraft(null); }}>
        {draft && (
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto"
            onEscapeKeyDown={(event) => {
              if (event.target instanceof HTMLElement && event.target.matches("#provider-model[aria-expanded=true]")) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              if (!editorTrigger.current?.isConnected) return;
              event.preventDefault();
              editorTrigger.current.focus();
            }}>
            <DialogHeader className="pr-8 text-left">
              <DialogTitle>{setup ? "Set up AI features" : draft.id ? "Edit model provider" : "Add model provider"}</DialogTitle>
              <DialogDescription>{setup
                ? "Choose a model provider and test its connection. Select Save to turn on AI features."
                : "Configure a model and its request settings."}</DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={(event) => {
              event.preventDefault();
              if (busy || disabled || restrictedThinking || invalidProviderSearch || (setup && !tested)) return;
              if (!draft.name.trim() || !draft.model.trim()) {
                setMessage("");
                setError("Enter a provider name and model.");
                return;
              }
              if (editorDirty || tested || setup) {
                void run(async () => {
                  await onSave({ ...draft, verify: tested }, setup);
                  setDraft(null);
                  return "";
                }, "Saving provider…");
              } else {
                setDraft(null);
              }
            }}>
              <fieldset disabled={busy || disabled} className="min-w-0 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="provider-name">Name</Label>
                  <Input id="provider-name" required maxLength={100} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="provider-preset">Provider</Label>
                  <select id="provider-preset" className={selectClass} value={preset} onChange={(event) => selectPreset(event.target.value as Preset, draft)}>
                    {Object.entries(presets).map(([key, entry]) => <option key={key} value={key}>{entry.label}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="provider-url">Base URL</Label>
                  <Input id="provider-url" type="url" required maxLength={500} placeholder="https://provider.example/v1" value={draft.base_url}
                    readOnly={preset !== "custom" && preset !== "native"} onChange={(event) => {
                      setDraft({ ...draft, base_url: event.target.value, api_key: undefined, clear_key: false });
                      setModels([]);
                      setCapabilities(null);
                    }} />
                </div>
                {preset === "custom" && (
                  <div className="space-y-2">
                    <Label htmlFor="provider-protocol">API format</Label>
                    <select id="provider-protocol" className={selectClass} value={draft.protocol} onChange={(event) => {
                      setDraft({ ...draft, protocol: event.target.value as ProviderDraft["protocol"], api_key: undefined, clear_key: false });
                      setCapabilities(null);
                      setModels([]);
                    }}>
                      <option value="compatible">OpenAI-compatible chat</option>
                      <option value="responses">OpenAI Responses</option>
                    </select>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="provider-key">Provider API key</Label>
                  <Input id="provider-key" type="password" autoComplete="new-password"
                    required={presetRequiresKey && (!hasSavedKey || draft.clear_key)}
                    placeholder={hasSavedKey && !draft.clear_key ? "Key configured" : presetRequiresKey ? "Enter API key" : "Optional"}
                    value={draft.api_key ?? ""} onChange={(event) => {
                      setDraft({ ...draft, api_key: event.target.value, clear_key: false });
                      setModels([]);
                      setCapabilities(null);
                    }} />
                  {hasSavedKey && (
                    <Label className="flex min-h-10 items-center gap-2">
                      <input type="checkbox" checked={draft.clear_key ?? false} onChange={(event) => {
                        setDraft({ ...draft, clear_key: event.target.checked, api_key: "" });
                        setModels([]);
                        setCapabilities(null);
                      }} />
                      Remove saved key
                    </Label>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="provider-model">Model</Label>
                  <SearchablePicker id="provider-model" label="Model" className="h-11" required maxLength={160}
                    value={draft.model} choices={[...new Set([...models, ...(draft.model ? [draft.model] : [])])]}
                    placeholder="Search models or enter a model ID" searchKey={modelSearchKey}
                    status={models.length === 0 ? "Find models from your provider, or enter a model ID." : undefined}
                    onChange={(model) => {
                      if (!model) return;
                      void run(async () => {
                        await selectModel(draft, model);
                        return "";
                      }, "Checking model options…");
                    }} />
                  <Button type="button" variant="outline" disabled={!validConnection} onClick={() => void run(async () => {
                    const available = await listAiModels(draft);
                    setModels(available);
                    if (!draft.model && available[0]) await selectModel(draft, available[0]);
                    return available.length ? `Found ${available.length} models.` : "Enter a model ID manually.";
                  }, "Finding models…")}>Find models</Button>
                </div>
                <SettingsAccordion title="Advanced">
                  <div className="space-y-2">
                    <div className="flex items-center gap-1">
                      <Label htmlFor="provider-thinking">Thinking level</Label>
                      <InfoTip label="thinking level">Available thinking levels depend on the selected model.</InfoTip>
                    </div>
                    <select id="provider-thinking" className={selectClass} value={draft.thinking_level ?? ""} onChange={(event) => setDraft({
                      ...draft, thinking_level: event.target.value || null,
                    })}>
                      <option value="">Model default</option>
                      {levels.map((level) => <option key={level} value={level}>{thinkingLabel(level)}</option>)}
                      {draft.thinking_level && !levels.includes(draft.thinking_level) && (
                        <option value={draft.thinking_level}>{thinkingLabel(draft.thinking_level)} (saved)</option>
                      )}
                    </select>
                  </div>
                  <div className="flex h-11 min-w-0 items-center justify-between gap-1 rounded-md border px-3">
                    <div className="flex items-center gap-1">
                      <span className="text-sm font-medium">Web search</span>
                      <InfoTip label="web search">
                        {preset === "native" ? "Web search is off for Ollama."
                          : capabilities?.provider_search ? "Uses the selected provider’s built-in search."
                          : capabilities ? "This model configuration does not offer web search."
                          : "Select a model to check whether it supports web search."}
                      </InfoTip>
                    </div>
                    <FeatureSwitch label="Provider web search"
                      checked={draft.search_mode === "provider"}
                      disabled={busy || disabled || preset === "native" || (!capabilities?.provider_search && draft.search_mode === "off")}
                      onChange={(enabled) => setDraft({ ...draft, search_mode: enabled ? "provider" : "off" })} />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-1">
                      <Label htmlFor="provider-max-output">Max output tokens</Label>
                      <InfoTip label="maximum output tokens">Leave blank for the default. Some models count thinking tokens toward this limit.</InfoTip>
                    </div>
                    <Input id="provider-max-output" type="number" min={1} max={capabilities?.max_output_tokens ?? 1_000_000}
                      value={draft.max_output_tokens ?? ""} placeholder="Default" onChange={(event) => setDraft({
                        ...draft, max_output_tokens: event.target.value ? Number(event.target.value) : null,
                      })} />
                  </div>
                </SettingsAccordion>
                {restrictedThinking && (
                  <p className="text-sm text-destructive">Choose a supported thinking level or use Model default under Advanced.</p>
                )}
                {invalidProviderSearch && (
                  <p className="text-sm text-destructive">Turn off Web search under Advanced for this model.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={!validConnection || !draft.model.trim() || restrictedThinking || invalidProviderSearch}
                    onClick={() => void run(async () => {
                      setPassedTest(null);
                      await testAiProvider(draft);
                      setPassedTest(testInput);
                      return "";
                    })}>Test configuration</Button>
                  <Button type="submit" disabled={restrictedThinking || invalidProviderSearch || (setup && !tested)}>
                    Save
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
                </div>
              </fieldset>
              {pending && <p role="status" className="text-sm text-muted-foreground">{pending}</p>}
              {tested && <p role="status" className="text-sm text-muted-foreground">Connection test passed.</p>}
              {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </form>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
