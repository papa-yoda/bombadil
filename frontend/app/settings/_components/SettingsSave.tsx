"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

type Pending = { dirty: boolean; busy: boolean; save: () => Promise<void> };
type Register = (id: string, entry: Pending) => () => void;

const SaveContext = createContext<Register | null>(null);
const warning = "Leave Settings without saving your changes?";

type HistoryNavigationEvent = Event & {
  navigationType: string;
  destination: { url: string };
};

function useLeaveWarning(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let url = location.href;
    let state = history.state;
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;

    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    function linkClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const destination = new URL(link.href, location.href);
      if (destination.origin === location.origin && destination.pathname !== location.pathname && !window.confirm(warning)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function navigate(event: Event) {
      const attempt = event as HistoryNavigationEvent;
      if (attempt.navigationType === "traverse" && attempt.cancelable
        && new URL(attempt.destination.url).pathname !== new URL(url).pathname && !window.confirm(warning)) {
        event.preventDefault();
      }
    }

    function popState(event: PopStateEvent) {
      if (location.pathname === new URL(url).pathname) {
        url = location.href;
        state = history.state;
        return;
      }
      if (window.confirm(warning)) return;
      event.stopImmediatePropagation();
      history.pushState(state, "", url);
    }

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", linkClick, true);
    if (navigation) navigation.addEventListener("navigate", navigate);
    else window.addEventListener("popstate", popState, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", linkClick, true);
      if (navigation) navigation.removeEventListener("navigate", navigate);
      else window.removeEventListener("popstate", popState, true);
    };
  }, [enabled]);
}

export function useSettingsSave(id: string, dirty: boolean, busy: boolean, save: Pending["save"]) {
  const register = useContext(SaveContext);
  const callback = useRef(save);

  useEffect(() => { callback.current = save; }, [save]);
  useEffect(() => register?.(id, { dirty, busy, save: () => callback.current() }), [id, dirty, busy, register]);
}

export default function SettingsSave({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Record<string, Pending>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const register = useCallback<Register>((id, entry) => {
    setEntries((current) => ({ ...current, [id]: entry }));
    return () => setEntries((current) => {
      if (current[id] !== entry) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const pending = Object.entries(entries).filter(([, entry]) => entry.dirty).sort(([a], [b]) => a.localeCompare(b));
  const dirty = pending.length > 0;
  useLeaveWarning(dirty || saving);

  async function save() {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      for (const [, entry] of pending) await entry.save();
      setMessage("Settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SaveContext.Provider value={register}>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div id="settings-scroll" inert={saving} className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-4 pr-1">
          <TooltipProvider delayDuration={150}>{children}</TooltipProvider>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-background px-3 py-3">
          <div className="text-sm">
            {error ? <p role="alert" className="text-destructive">{error}</p>
              : dirty ? <p className="text-muted-foreground">Unsaved changes</p>
              : message && <p role="status" className="text-muted-foreground">{message}</p>}
          </div>
          <Button type="button" disabled={!dirty || saving || Object.values(entries).some((entry) => entry.busy)}
            onClick={() => void save()}>
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </footer>
      </div>
    </SaveContext.Provider>
  );
}
