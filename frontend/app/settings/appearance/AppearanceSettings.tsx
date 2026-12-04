"use client";

import { useState } from "react";
import { type ThemePreference, useTheme } from "@/lib/useTheme";
import { useSettingsSave } from "../_components/SettingsSave";
import FeatureCard from "../_components/FeatureCard";

const options: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export default function AppearanceSettings() {
  const { preference, setPreference } = useTheme();
  const [draft, setDraft] = useState<ThemePreference | null>(null);
  const saveError = useSettingsSave("50-appearance", {
    label: "Appearance", dirty: draft !== null && draft !== preference,
    save: async () => {
      if (draft) setPreference(draft);
      setDraft(null);
    },
    discard: () => setDraft(null),
  });

  return (
    <FeatureCard id="theme-heading" title="Color theme" description="System, light, or dark."
      info="System follows this device’s appearance. The preference is saved in this browser.">
      <fieldset className="grid grid-cols-3 gap-2">
        <legend className="sr-only">Color theme</legend>
        {options.map(({ value, label }) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border px-1 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:outline-2 has-focus-visible:outline-ring">
            <input type="radio" name="theme" value={value} checked={(draft ?? preference) === value}
              onChange={() => setDraft(value)} className="sr-only" />
            {label}
          </label>
        ))}
      </fieldset>
      {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
    </FeatureCard>
  );
}
