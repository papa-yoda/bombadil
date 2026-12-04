"use client";

import { useEffect, useState } from "react";
import AiProviders from "@/components/AiProviders";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getAiLookupSettings, removeAiProvider, saveAiLookupSettings, saveAiProvider, type ProviderDraft } from "@/lib/api";
import type { AiLookupSettings } from "@/lib/types";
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
  const [removals, setRemovals] = useState<number[]>([]);
  const [providerBusy, setProviderBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getAiLookupSettings().then((result) => {
      setSettings(result);
      setSavedPreferences(preferences(result));
    }).catch(() => setError("Could not load AI Integration settings."));
  }, []);

  const preferenceChanges = settings !== null && JSON.stringify(preferences(settings)) !== JSON.stringify(savedPreferences);
  const providers = (settings?.providers ?? []).filter(({ id }) => !removals.includes(id));
  const providerError = settings?.enabled && providers.length === 0
    ? "Add a model provider to enable AI Integration." : undefined;
  const saveError = useSettingsSave("10-ai", {
    label: "AI Integration", dirty: preferenceChanges || removals.length > 0,
    busy: providerBusy,
    blocker: providerError,
    save: async (reportSaved) => {
      if (!settings) return;
      let next = settings;
      if (preferenceChanges) {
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

  async function saveProvider(draft: ProviderDraft, enable: boolean) {
    const result = await saveAiProvider(draft, enable);
    const saved = preferences(result);
    setSavedPreferences(saved);
    setSettings((current) => {
      if (!current || !savedPreferences) return result;
      const local = preferences(current);
      // Keep pending edits to settings that the provider save does not change.
      const pending = Object.fromEntries(
        (Object.keys(local) as (keyof typeof local)[])
          .filter((key) => local[key] !== savedPreferences[key] && !(enable && (key === "enabled" || key === "active_provider_id")))
          .map((key) => [key, local[key]]),
      );
      return { ...result, ...pending };
    });
  }

  function remove(id: number) {
    if (settings?.enabled && providers.length === 1) return;
    setRemovals((current) => [...current, id]);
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
      activeId={settings.active_provider_id}
      ollamaUrl={settings.default_ollama_url}
      onDefault={(id) => change({ active_provider_id: id })}
      onSave={saveProvider}
      onRemove={remove}
    />
  );

  return (
    <FeatureCard
      id="ai-features-heading"
      title="AI features"
      description="Enable AI assistance in Bombadil."
      info="Turning AI Integration off hides AI lookup and recommendations. Keep at least one provider to enable these features."
      actions={needsSetup && providerEditor}
      toggle={needsSetup ? undefined : { checked: settings.enabled, disabled, onChange: (enabled) => change({ enabled }) }}
      footer={!settings.enabled && saveError && (
        <div className="px-4 pb-3">
          <p role="alert" className="text-sm text-destructive">{saveError}</p>
        </div>
      )}
    >
      {settings.enabled && <>
        {defaultProvider && (
          <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="font-medium">Default provider</dt>
            <dd className="min-w-0 wrap-anywhere text-muted-foreground">
              {defaultProvider.name} · {defaultProvider.model}
            </dd>
          </dl>
        )}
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
