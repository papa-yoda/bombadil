"use client";

import { useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";

const listeners = new Set<() => void>();
const colorScheme = "(prefers-color-scheme: dark)";
let localPreference: ThemePreference | undefined;

function getPreference(): ThemePreference {
  if (localPreference !== undefined) return localPreference;
  try {
    const stored = window.localStorage.getItem("theme");
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Use the system preference when storage is unavailable.
  }
  return "system";
}

function getTheme() {
  const preference = getPreference();
  if (preference !== "system") return preference;
  return window.matchMedia(colorScheme).matches ? "dark" : "light";
}

function applyTheme() {
  document.documentElement.classList.toggle("dark", getTheme() === "dark");
  listeners.forEach((listener) => listener());
}

function onStorage(event: StorageEvent) {
  if (event.key === "theme" || event.key === null) {
    localPreference = undefined;
    applyTheme();
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    media = window.matchMedia(colorScheme);
    media.addEventListener("change", applyTheme);
    window.addEventListener("storage", onStorage);
    applyTheme();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      media?.removeEventListener("change", applyTheme);
      media = undefined;
      window.removeEventListener("storage", onStorage);
    }
  };
}

let media: MediaQueryList | undefined;

function setPreference(preference: ThemePreference) {
  try {
    window.localStorage.setItem("theme", preference);
    localPreference = undefined;
  } catch {
    localPreference = preference;
  }
  applyTheme();
}

function toggle() {
  setPreference(getTheme() === "dark" ? "light" : "dark");
}

export function useTheme() {
  const preference = useSyncExternalStore(subscribe, getPreference, () => "system" as const);
  const theme = useSyncExternalStore(subscribe, getTheme, () => "light" as const);
  return { preference, theme, setPreference, toggle };
}
