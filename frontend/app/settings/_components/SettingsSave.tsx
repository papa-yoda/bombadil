"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipPortal, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

type SaveProgress = (step: string) => void;
type Pending = {
  label: string;
  dirty: boolean;
  busy?: boolean;
  editing?: boolean;
  blocker?: string;
  validate?: () => Promise<void>;
  save?: (reportSaved: SaveProgress) => Promise<void>;
  discard?: () => void;
};
type Registered = Pending & { sectionId: string | null };
type Register = (id: string, entry: Registered) => () => void;
type SaveError = { id: string; message: string };
type Result = { saved: string[]; error?: SaveError };

const SaveContext = createContext<Register | null>(null);
const SaveErrorContext = createContext<SaveError | undefined>(undefined);
const SectionContext = createContext<string | null>(null);
const UnsavedSectionsContext = createContext<ReadonlySet<string>>(new Set());
const warning = "Leave Settings without saving your changes?";

export function SettingsSectionScope({ id, children }: { id: string; children: ReactNode }) {
  return <SectionContext.Provider value={id}>{children}</SectionContext.Provider>;
}

export function UnsavedSettingsDot({ sectionId }: { sectionId: string }) {
  const unsaved = useContext(UnsavedSectionsContext);
  if (!unsaved.has(sectionId)) return null;
  return (
    <span title="Unsaved changes" className="inline-flex shrink-0 items-center">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-warning-foreground" />
      <span className="sr-only">, unsaved changes</span>
    </span>
  );
}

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
  const error = useContext(SaveErrorContext);
  const sectionId = useContext(SectionContext);
  const latest = useRef(entry);
  const { label, dirty, busy, editing, blocker } = entry;

  useEffect(() => { latest.current = entry; }, [entry]);
  useEffect(() => register?.(id, {
    label, dirty, busy, editing, blocker, sectionId,
    validate: async () => { await latest.current.validate?.(); },
    save: async (reportSaved) => { await latest.current.save?.(reportSaved); },
    discard: () => latest.current.discard?.(),
  }), [id, label, dirty, busy, editing, blocker, register, sectionId]);
  return error?.id === id && dirty ? error.message : undefined;
}

export default function SettingsSave({ navigation, children }: { navigation: ReactNode; children: ReactNode }) {
  const [entries, setEntries] = useState<Record<string, Registered>>({});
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
  const unsavedSections = new Set(pending.flatMap(([, { sectionId }]) => sectionId ? [sectionId] : []));
  const busy = Object.values(entries).some((entry) => entry.busy || entry.editing);
  const blockers = pending.flatMap(([, { blocker }]) => blocker ? [blocker] : []);
  const blocked = blockers.length > 0 && !saving;
  const canSave = pending.length > 0 && !busy && !blocked && !saving;
  useLeaveWarning(pending.length > 0 || saving || Object.values(entries).some((entry) => entry.editing));

  async function save() {
    if (!canSave || saveInProgress.current) return;
    saveInProgress.current = true;
    setSaving(true);
    const saved = new Set(result?.error ? result.saved : []);
    setResult(undefined);
    let sectionId = "";
    try {
      for (const [id, entry] of pending) {
        sectionId = id;
        await entry.validate?.();
      }
      for (const [id, entry] of pending) {
        sectionId = id;
        await entry.save?.((step) => saved.add(`${entry.label} (${step})`));
        for (const label of saved) {
          if (label.startsWith(`${entry.label} (`)) saved.delete(label);
        }
        saved.add(entry.label);
      }
      setResult({ saved: [...saved] });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save changes. Try again.";
      setResult({ saved: [...saved], error: { id: sectionId, message } });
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
      <SaveErrorContext.Provider value={result?.error}>
        <UnsavedSectionsContext.Provider value={unsavedSections}>
          {navigation}
          <TooltipProvider delayDuration={150}>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div id="settings-scroll" inert={saving} className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-4 pr-1">
                {children}
              </div>
              <footer className="flex max-h-[40dvh] shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-2 overflow-y-auto border-t bg-background px-3 py-3">
                {result?.saved.length ? <p role="status" className="min-w-0 flex-1 basis-56 wrap-anywhere text-sm">Saved {result.saved.join(", ")}.</p> : null}
                <div className="flex flex-wrap gap-2">
                  {pending.length > 0 && <Button type="button" variant="outline" disabled={saving || busy} onClick={discard}>
                    Discard changes
                  </Button>}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button type="button" disabled={!canSave && !blocked} aria-disabled={blocked || undefined}
                        className="aria-disabled:bg-muted aria-disabled:text-muted-foreground" onClick={() => void save()}>
                        {saving ? "Saving…" : "Save settings"}
                      </Button>
                    </TooltipTrigger>
                    {blocked && (
                      <TooltipPortal>
                        <TooltipContent side="top" align="end" className="max-w-[min(20rem,calc(100vw-2rem))] wrap-anywhere">
                          {blockers.map((message) => <p key={message}>{message}</p>)}
                        </TooltipContent>
                      </TooltipPortal>
                    )}
                  </Tooltip>
                </div>
              </footer>
            </div>
          </TooltipProvider>
        </UnsavedSectionsContext.Provider>
      </SaveErrorContext.Provider>
    </SaveContext.Provider>
  );
}
