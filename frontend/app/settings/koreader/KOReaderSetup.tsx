"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { disconnectKOReader, getKOReaderSettings, saveKOReaderSettings, type KOReaderDevice, type KOReaderSettings } from "@/lib/api";
import FeatureCard from "../_components/FeatureCard";
import { useSettingsSave } from "../_components/SettingsSave";
import SettingsAccordion from "../_components/SettingsAccordion";
import PairingWizard from "./PairingWizard";
import ProgressAutomation from "./ProgressAutomation";
import ProgressSyncSetup from "./ProgressSyncSetup";

const permissions = [
  { key: "ebook_delivery", label: "Ebook delivery", short: "Ebooks" },
  { key: "highlight_uploads", label: "Highlight uploads", short: "Highlights" },
  { key: "auto_receive", label: "Automatically send new ebooks", short: "Auto-send" },
] as const;

function readerPreferences(settings: KOReaderSettings) {
  const { progress_sync, automation, devices } = settings;
  const delivery_device_ids = devices.filter((device) => device.ebook_delivery).map(({ id }) => id);
  const highlight_device_ids = devices.filter((device) => device.highlight_uploads).map(({ id }) => id);
  const auto_device_ids = devices.filter((device) => device.ebook_delivery && device.auto_receive).map(({ id }) => id);
  return {
    progress_sync, automation, delivery_device_ids, highlight_device_ids, auto_device_ids,
    ebook_delivery: delivery_device_ids.length > 0, highlight_uploads: highlight_device_ids.length > 0,
    auto_send: auto_device_ids.length > 0,
  };
}

export default function KOReaderSetup() {
  const [settings, setSettings] = useState<KOReaderSettings | null>(null);
  const [saved, setSaved] = useState<KOReaderSettings | null>(null);
  const [pairing, setPairing] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getKOReaderSettings().then((result) => {
      if (active) {
        setSettings(result);
        setSaved(result);
      }
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Could not load KOReader settings.");
    });
    return () => { active = false; };
  }, []);

  const pending = settings && readerPreferences(settings);
  const dirty = pending !== null && saved !== null && JSON.stringify(pending) !== JSON.stringify(readerPreferences(saved));
  const automation = pending?.automation;
  const activityWindowError = automation &&
    (!Number.isInteger(automation.activity_window_minutes) || automation.activity_window_minutes < 0 || automation.activity_window_minutes > 1440)
    ? "Enter an activity window from 0 to 1440 minutes." : undefined;
  const completionReviewError = automation &&
    (!Number.isInteger(automation.completion_review_percent) || automation.completion_review_percent < 1 || automation.completion_review_percent > 100)
    ? "Enter a completion review threshold from 1 to 100%." : undefined;
  const saveError = useSettingsSave("40-koreader", {
    label: "KOReader", dirty, busy: busy || pairing,
    blocker: [activityWindowError, completionReviewError].filter(Boolean).join(" ") || undefined,
    save: async () => {
      if (!pending) return;
      const updated = await saveKOReaderSettings(pending);
      setSettings(updated);
      setSaved(updated);
    },
    discard: () => setSettings(saved),
  });

  if (!settings) return error
    ? <p role="alert" className="text-sm text-destructive">{error}</p>
    : <p role="status" className="text-sm text-muted-foreground">Loading KOReader settings…</p>;

  function update(changes: Partial<KOReaderSettings>) {
    setSettings((current) => current && { ...current, ...changes });
  }

  function changeDevice(id: number, changes: Partial<Pick<KOReaderDevice, "ebook_delivery" | "highlight_uploads" | "auto_receive">>) {
    setSettings((current) => current && {
      ...current,
      devices: current.devices.map((device) => device.id === id ? {
        ...device, ...changes, ...(changes.ebook_delivery === false ? { auto_receive: false } : {}),
      } : device),
    });
  }

  async function refreshReaders() {
    const actual = await getKOReaderSettings();
    setSettings((current) => current && {
      ...current,
      devices: actual.devices.map((device) => {
        const draft = current.devices.find(({ id }) => id === device.id);
        const previous = saved?.devices.find(({ id }) => id === device.id);
        const merged = { ...device };
        if (draft && previous) {
          for (const { key } of permissions) {
            if (draft[key] !== previous[key]) merged[key] = draft[key];
          }
        }
        return merged;
      }),
    });
    setSaved((previous) => previous && { ...previous, devices: actual.devices });
    return actual.devices;
  }

  async function disconnect(id: number) {
    setBusy(true);
    setError("");
    try {
      await disconnectKOReader(id);
      setConfirmDisconnect(null);
      await refreshReaders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect this reader.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ProgressSyncSetup enabled={settings.progress_sync} onChange={(enabled) => update({ progress_sync: enabled })}
        showAutomationWhenDisabled={!!(activityWindowError || completionReviewError)}>
        <ProgressAutomation automation={settings.automation} onChange={(automation) => update({ automation })}
          activityWindowError={activityWindowError} completionReviewError={completionReviewError} />
      </ProgressSyncSetup>
      {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}

      <FeatureCard
        id="readers-heading"
        title="Paired readers"
        description="Manage ebook delivery and highlight uploads for each KOReader device."
        info="Deliveries require EPUB, CBZ, or CBR files in Bombadil storage. Auto-send queues new uploads for the selected readers. Turning off highlights keeps previously imported highlights."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => setPairing(true)}>Pair reader</Button>
          </div>
        }
      >
        {settings.devices.length > 0 && (
          <SettingsAccordion id="manage-readers" title="Manage readers" defaultOpen>
            <div className="overflow-x-auto">
              <table className="w-full min-w-56 table-fixed text-sm">
                <caption className="sr-only">KOReader features by device</caption>
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-2/5 pb-2 text-left font-medium">Reader</th>
                    {permissions.map(({ key, label, short }) => (
                      <th key={key} scope="col" className="break-words px-0.5 pb-2 text-center font-medium" title={label}>{short}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y border-t">
                  {settings.devices.map((device) => (
                    <tr key={device.id}>
                      <th scope="row" className="break-words py-2 pr-1 text-left font-medium">
                        {device.name}
                        {confirmDisconnect === device.id ? (
                          <div className="flex flex-wrap">
                            <Button size="sm" variant="ghost" className="h-7 px-0.5 text-destructive" disabled={busy}
                              onClick={() => void disconnect(device.id)}>Confirm</Button>
                            <Button size="sm" variant="ghost" className="h-7 px-1" onClick={() => setConfirmDisconnect(null)} disabled={busy}>Cancel</Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="ghost" className="block h-7 px-0.5 font-normal text-muted-foreground"
                            disabled={busy} aria-label={`Disconnect ${device.name}`}
                            onClick={() => setConfirmDisconnect(device.id)}>Disconnect</Button>
                        )}
                      </th>
                      {permissions.map(({ key, label }) => (
                        <td key={key} className="text-center align-middle">
                          <label className="flex min-h-10 items-center justify-center">
                            <input type="checkbox" className="size-4" aria-label={`${label} for ${device.name}`}
                              checked={device[key] && (key !== "auto_receive" || device.ebook_delivery)}
                              disabled={busy || (key === "auto_receive" && !device.ebook_delivery)}
                              onChange={(event) => changeDevice(device.id, { [key]: event.target.checked })} />
                          </label>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SettingsAccordion>
        )}
      </FeatureCard>
      {pairing && <PairingWizard
        onClose={() => setPairing(false)}
        onVerified={async (id) => {
          const device = (await refreshReaders()).find((reader) => reader.id === id);
          if (!device) throw new Error("Could not find the paired reader. Check the connection again.");
          return device;
        }}
        onApply={(id, changes) => {
          changeDevice(id, changes);
          setPairing(false);
        }}
      />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
