"use client";

import { useEffect, useRef, useState } from "react";
import AiProviders from "@/components/AiProviders";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getAiLookupSettings, removeAiProvider, saveAiLookupSettings, saveAiProvider, type ProviderDraft } from "@/lib/api";
import type { AiCapabilities, AiLookupSettings, AiProvider } from "@/lib/types";
import FeatureCard from "../_components/FeatureCard";
import SettingsAccordion from "../_components/SettingsAccordion";
import { useSettingsSave } from "../_components/SettingsSave";
import PromptEditor from "./PromptEditor";

const prompts = [
  {
    field: "prompt", defaultField: "default_prompt", title: "Book lookup",
    providerField: "lookup_provider_id", description: "Find books from titles, links, or clues.",
  },
  {
    field: "similar_prompt", defaultField: "default_similar_prompt", title: "Similar books",
    providerField: "similar_provider_id", description: "Recommend books from an existing title.",
  },
] as const;

function preferences(settings: AiLookupSettings) {
  const { enabled, active_provider_id, lookup_provider_id, similar_provider_id, prompt, similar_prompt } = settings;
  return { enabled, active_provider_id, lookup_provider_id, similar_provider_id, prompt, similar_prompt };
}

export default function AiSettings() {
  const [settings, setSettings] = useState<AiLookupSettings | null>(null);
  const [savedPreferences, setSavedPreferences] = useState<ReturnType<typeof preferences> | null>(null);
  const [updates, setUpdates] = useState<Record<number, { draft: ProviderDraft; provider: AiProvider }>>({});
  const [removals, setRemovals] = useState<number[]>([]);
  const [providerBusy, setProviderBusy] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(-1);

  useEffect(() => {
    getAiLookupSettings().then((result) => {
      setSettings(result);
      setSavedPreferences(preferences(result));
    }).catch(() => setError("Could not load AI Integration settings."));
  }, []);

  const preferenceChanges = settings !== null && JSON.stringify(preferences(settings)) !== JSON.stringify(savedPreferences);
  const providers = [
    ...(settings?.providers ?? []).filter(({ id }) => !removals.includes(id)).map((provider) => updates[provider.id]?.provider ?? provider),
    ...Object.values(updates).filter(({ provider }) => provider.id < 0).map(({ provider }) => provider),
  ];
  const providerError = settings?.enabled && providers.length === 0
    ? "Add a model provider to enable AI Integration." : undefined;
  const saveError = useSettingsSave("10-ai", {
    label: "AI Integration", dirty: preferenceChanges || Object.keys(updates).length > 0 || removals.length > 0,
    busy: providerBusy,
    blocker: providerError,
    save: async (reportSaved) => {
      if (!settings) return;
      let next = settings;
      let baseline = savedPreferences;
      for (const { draft, provider } of Object.values(updates)) {
        const result = await saveAiProvider({ ...draft, id: provider.id > 0 ? provider.id : undefined });
        const id = result.saved_provider_id ?? (provider.id > 0 ? provider.id : null);
        if (id === null) throw new Error("Could not identify the new model provider.");
        baseline = preferences(result);
        setSavedPreferences(baseline);
        next = {
          ...next,
          providers: result.providers,
          active_provider_id: next.active_provider_id === provider.id ? id : next.active_provider_id,
          lookup_provider_id: next.lookup_provider_id === provider.id ? id : next.lookup_provider_id,
          similar_provider_id: next.similar_provider_id === provider.id ? id : next.similar_provider_id,
        };
        setSettings(next);
        setUpdates((current) => {
          const remaining = { ...current };
          delete remaining[provider.id];
          return remaining;
        });
        reportSaved(`provider ${provider.name}`);
      }
      if (JSON.stringify(preferences(next)) !== JSON.stringify(baseline)) {
        next = await saveAiLookupSettings(preferences(next));
        setSettings(next);
        setSavedPreferences(preferences(next));
        reportSaved("preferences");
      }
      for (const id of removals) {
        const name = next.providers.find((provider) => provider.id === id)?.name;
        next = await removeAiProvider(id);
        setSettings(next);
        setSavedPreferences(preferences(next));
        setRemovals((remaining) => remaining.filter((item) => item !== id));
        reportSaved(name ? `removed ${name}` : "provider removal");
      }
    },
    discard: () => {
      if (savedPreferences) setSettings((current) => current && { ...current, ...savedPreferences });
      setUpdates({});
      setRemovals([]);
    },
  });

  if (!settings) return <FeatureCard id="ai-features-heading" title="AI features">
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p>
      : <p role="status" className="text-sm text-muted-foreground">Loading AI settings…</p>}
  </FeatureCard>;

  const disabled = providerBusy;
  const defaultProvider = providers.find((provider) => provider.id === settings.active_provider_id);
  const hasVerifiedDefault = defaultProvider?.verified;
  const restoringEnabled = savedPreferences?.enabled && savedPreferences.active_provider_id === settings.active_provider_id;
  const needsSetup = !settings.enabled && !hasVerifiedDefault && !restoringEnabled;
  function change(changes: Partial<AiLookupSettings>) {
    setSettings((current) => current && { ...current, ...changes });
  }

  function stage(draft: ProviderDraft, capabilities: AiCapabilities | null, hasKey: boolean, enable: boolean) {
    const id = draft.id ?? nextId.current--;
    const { name, protocol, base_url, model, thinking_level, search_mode, max_output_tokens } = draft;
    if (enable) change({ enabled: true, active_provider_id: id });
    else if (settings?.active_provider_id == null) change({ active_provider_id: id });
    setUpdates((current) => ({
      ...current,
      [id]: {
        draft: { ...draft, id },
        provider: {
          id, name: name.trim(), protocol, base_url: base_url.trim().replace(/\/+$/, ""), model: model.trim(),
          thinking_level, search_mode, max_output_tokens,
          key_configured: hasKey,
          verified: draft.verify === true,
          capabilities: capabilities ?? { thinking_levels: [], provider_search: false, max_output_tokens: null },
        },
      },
    }));
  }

  function remove(id: number) {
    if (settings?.enabled && providers.length === 1) return;
    if (id > 0) setRemovals((current) => [...current, id]);
    setUpdates((current) => {
      const remaining = { ...current };
      delete remaining[id];
      return remaining;
    });
    if (settings) change({
      active_provider_id: settings.active_provider_id === id ? providers.find((provider) => provider.id !== id)?.id ?? null : settings.active_provider_id,
      lookup_provider_id: settings.lookup_provider_id === id ? null : settings.lookup_provider_id,
      similar_provider_id: settings.similar_provider_id === id ? null : settings.similar_provider_id,
    });
  }

  const providerEditor = (
    <AiProviders
      disabled={disabled}
      enabled={settings.enabled}
      onBusyChange={setProviderBusy}
      providers={providers}
      savedProviders={settings.providers}
      updates={updates}
      activeId={settings.active_provider_id}
      ollamaUrl={settings.default_ollama_url}
      onDefault={(id) => change({ active_provider_id: id })}
      onApply={stage}
      onRemove={remove}
    />
  );

  const providerSummary = !needsSetup && defaultProvider && (
    <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="font-medium">Default provider</dt>
      <dd className="min-w-0 wrap-anywhere text-muted-foreground">
        {defaultProvider.name} · {defaultProvider.model}
      </dd>
    </dl>
  );

  return (
    <FeatureCard
      id="ai-features-heading"
      title="AI features"
      description="Enable AI assistance in Bombadil."
      info="Turning AI Integration off hides AI lookup and recommendations. Keep at least one provider to enable these features."
      actions={needsSetup && providerEditor}
      toggle={needsSetup ? undefined : { checked: settings.enabled, disabled, onChange: (enabled) => change({ enabled }) }}
      footer={!settings.enabled && (providerSummary || saveError) && (
        <div className="space-y-2 px-4 pb-3">
          {providerSummary}
          {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        </div>
      )}
    >
      {settings.enabled && <>
        {providerSummary}
        {providerEditor}
        {(providerError || saveError) && <p role="alert" className="text-sm text-destructive">{providerError || saveError}</p>}
        <SettingsAccordion id="advanced-ai-settings" title="Advanced AI settings" description="Provider overrides and prompts.">
          {prompts.map(({ field, defaultField, title, description, providerField }) => {
            const id = `ai-${field}`;
            return (
              <section key={field} aria-labelledby={`${id}-heading`} className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
                <div>
                  <h4 id={`${id}-heading`} tabIndex={-1} className="rounded-sm text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">{title}</h4>
                  <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                <div className="grid min-w-0 justify-items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <div className="w-full min-w-0 space-y-1.5">
                    <Label htmlFor={`${id}-provider`} id={`${id}-provider-label`}>Provider override</Label>
                    <Select disabled={disabled} value={String(settings[providerField] ?? "default")}
                      onValueChange={(value) => change({ [providerField]: value === "default" ? null : Number(value) })}>
                      <SelectTrigger id={`${id}-provider`} aria-labelledby={`${id}-heading ${id}-provider-label`}
                        className="h-auto min-h-11 min-w-0 gap-2 bg-background text-left shadow-none sm:min-h-9 [&>span:first-child]:min-w-0 [&>span:first-child]:wrap-anywhere">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[var(--radix-select-content-available-width)]">
                        <SelectItem value="default">Use default provider</SelectItem>
                        {providers.map((provider) => (
                          <SelectItem key={provider.id} value={String(provider.id)} className="wrap-anywhere [&>span:last-child]:min-w-0">
                            {provider.name} · {provider.model}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <PromptEditor id={id} title={title} value={settings[field]} defaultPrompt={settings[defaultField]}
                    disabled={disabled} onApply={(value) => change({ [field]: value })} />
                </div>
              </section>
            );
          })}
        </SettingsAccordion>
      </>}
    </FeatureCard>
  );
}
