"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

type Blocker = { message: string; field: string };
type SaveProgress = (step: string) => void;
type Pending = {
  label: string;
  dirty: boolean;
  busy?: boolean;
  editing?: boolean;
  blocker?: Blocker;
  validate?: () => Promise<void>;
  validationField?: string;
  save?: (reportSaved: SaveProgress) => Promise<void>;
  discard?: () => void;
};
type Register = (id: string, entry: Pending) => () => void;
type Result = { saved: string[]; error?: string; field?: string };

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

export function useSettingsSave(id: string, entry: Pending) {
  const register = useContext(SaveContext);
  const latest = useRef(entry);
  const { label, dirty, busy, editing, validationField } = entry;
  const message = entry.blocker?.message;
  const field = entry.blocker?.field;

  useEffect(() => { latest.current = entry; }, [entry]);
  useEffect(() => register?.(id, {
    label, dirty, busy, editing, validationField,
    blocker: message && field ? { message, field } : undefined,
    validate: async () => { await latest.current.validate?.(); },
    save: async (reportSaved) => { await latest.current.save?.(reportSaved); },
    discard: () => latest.current.discard?.(),
  }), [id, label, dirty, busy, editing, message, field, validationField, register]);
}

function BlockerLink({ field, children }: { field: string; children: ReactNode }) {
  return <a href={`#${field}`} className="underline underline-offset-2" onClick={(event) => {
    const target = document.getElementById(field);
    if (!target) return;
    event.preventDefault();
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
  }}>{children}</a>;
}

export default function SettingsSave({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Record<string, Pending>>({});
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result>();
  const saveInProgress = useRef(false);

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
  const busy = Object.values(entries).some((entry) => entry.busy || entry.editing);
  const blockers = pending.flatMap(([, { blocker }]) => blocker ? [blocker] : []);
  const canSave = pending.length > 0 && !busy && blockers.length === 0 && !saving;
  useLeaveWarning(pending.length > 0 || saving || Object.values(entries).some((entry) => entry.editing));

  async function save() {
    if (!canSave || saveInProgress.current) return;
    saveInProgress.current = true;
    setSaving(true);
    const saved = new Set(result?.error ? result.saved : []);
    setResult(undefined);
    let section = "";
    let field: string | undefined;
    try {
      for (const [, entry] of pending) {
        section = entry.label;
        field = entry.validationField;
        await entry.validate?.();
      }
      field = undefined;
      for (const [, entry] of pending) {
        section = entry.label;
        await entry.save?.((step) => saved.add(`${entry.label} (${step})`));
        for (const label of saved) {
          if (label.startsWith(`${entry.label} (`)) saved.delete(label);
        }
        saved.add(entry.label);
      }
      setResult({ saved: [...saved] });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Try saving again.";
      setResult({ saved: [...saved], error: `Could not save ${section}. ${message}`, field });
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }

  function discard() {
    for (const [, entry] of pending) entry.discard?.();
    setResult(undefined);
  }

  return (
    <SaveContext.Provider value={register}>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div id="settings-scroll" inert={saving} className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-4 pr-1">
          <TooltipProvider delayDuration={150}>{children}</TooltipProvider>
        </div>
        <footer className="flex max-h-[40dvh] shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 overflow-y-auto border-t bg-background px-3 py-3">
          <div className="min-w-0 flex-1 basis-56 space-y-1 wrap-anywhere text-sm">
            {result?.saved.length ? <p role="status">Saved {result.saved.join(", ")}.</p> : null}
            {pending.length > 0 && <p role="status" className="text-muted-foreground">
              Pending changes in {pending.map(([, entry]) => entry.label).join(", ")}.
            </p>}
            {result?.error && <p role="alert" className="text-destructive">
              {result.field ? <BlockerLink field={result.field}>{result.error}</BlockerLink> : result.error}
            </p>}
            {blockers.map(({ field, message }) => <p key={field} role="status" className="text-destructive">
              <BlockerLink field={field}>{message}</BlockerLink>
            </p>)}
          </div>
          <div className="flex flex-wrap gap-2">
            {pending.length > 0 && <Button type="button" variant="outline" disabled={saving || busy} onClick={discard}>
              Discard changes
            </Button>}
            <Button type="button" disabled={!canSave} onClick={() => void save()}>
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </footer>
      </div>
    </SaveContext.Provider>
  );
}
