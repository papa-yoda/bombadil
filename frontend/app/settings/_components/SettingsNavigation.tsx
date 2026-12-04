"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { settingsSections, type SettingsHeading } from "../sections";
import { UnsavedSettingsDot } from "./SettingsSave";

function flatten(headings: readonly SettingsHeading[], parent?: string): { id: string; parent?: string }[] {
  return headings.flatMap(({ id, children }) => [{ id, parent }, ...flatten(children ?? [], id)]);
}

const headings = flatten(settingsSections);
const parents = new Map(headings.map(({ id, parent }) => [id, parent]));
const firstSection = settingsSections[0].id;
const lastSection = settingsSections[settingsSections.length - 1].id;

function findTarget(area: HTMLElement, id: string): HTMLElement | undefined {
  const target = document.getElementById(id);
  return target && area.contains(target) ? target : undefined;
}

function nearestTarget(area: HTMLElement, id: string): HTMLElement | undefined {
  const parent = parents.get(id);
  return findTarget(area, id) ?? (parent ? nearestTarget(area, parent) : undefined);
}

function scrollToHeading(area: HTMLElement, target: HTMLElement, behavior: ScrollBehavior, focus: boolean) {
  for (let element: HTMLElement | null = target; element && element !== area; element = element.parentElement) {
    if (element instanceof HTMLDetailsElement) element.open = true;
  }
  if (focus) target.focus({ preventScroll: true });
  area.scrollTo({
    top: area.scrollTop + target.getBoundingClientRect().top - area.getBoundingClientRect().top - 4,
    behavior,
  });
}

export default function SettingsNavigation() {
  const [active, setActive] = useState<string>(firstSection);
  const [available, setAvailable] = useState<string[]>(() => settingsSections.map(({ id }) => id));
  const pickerOpen = useRef(false);
  const pickerTarget = useRef<HTMLElement | null>(null);
  const selected = useRef<string>(firstSection);
  const pinned = useRef(false);
  const waitingForAnchor = useRef<string | null>(null);

  function select(id: string) {
    selected.current = id;
    setActive(id);
  }

  useEffect(() => {
    const area = document.getElementById("settings-scroll");
    if (!area) return;
    let frame: number | undefined;

    function updateActive() {
      if (!area || pinned.current || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (pinned.current) return;
        const offset = area.getBoundingClientRect().top + 16;
        const atBottom = area.scrollTop > 0 && area.scrollHeight - area.clientHeight - area.scrollTop < 2;
        const last = headings.findLast(({ id }) => {
          const target = findTarget(area, id);
          return target && target.getClientRects().length && target.getBoundingClientRect().top <= offset;
        });
        select(atBottom ? lastSection : (last?.id ?? firstSection));
      });
    }

    function followHash(focus: boolean) {
      if (!area) return;
      const id = location.hash.slice(1) || firstSection;
      if (!parents.has(id)) {
        pinned.current = false;
        waitingForAnchor.current = null;
        updateActive();
        return;
      }
      pinned.current = true;
      waitingForAnchor.current = findTarget(area, id) ? null : id;
      const target = nearestTarget(area, id);
      if (target) {
        select(target.id);
        const focused = document.activeElement;
        const canMoveFocus = focused === document.body
          || (focused instanceof HTMLAnchorElement && focused.hash === location.hash);
        scrollToHeading(area, target, "instant", focus && canMoveFocus && target.id === id);
      }
    }

    function handleHashChange() {
      followHash(true);
    }

    function updateTargets() {
      if (!area) return;
      const ids = headings.flatMap(({ id }) => findTarget(area, id) ? [id] : []);
      setAvailable((current) => current.join(" ") === ids.join(" ") ? current : ids);
      const pending = waitingForAnchor.current;
      if (pending && ids.includes(pending)) {
        followHash(initialAnchor);
      } else if (!ids.includes(selected.current)) {
        pinned.current = true;
        select(nearestTarget(area, selected.current)?.id ?? firstSection);
      } else {
        updateActive();
      }
    }

    function resumeScrollTracking() {
      pinned.current = false;
      waitingForAnchor.current = null;
    }

    function handleKeyboard(event: KeyboardEvent) {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", "Tab"].includes(event.key)) {
        resumeScrollTracking();
      }
    }

    function handleScrollbar(event: PointerEvent) {
      if (event.target === area) resumeScrollTracking();
    }

    const resize = new ResizeObserver(() => {
      if (pinned.current) {
        const target = findTarget(area, selected.current);
        // Keep a deep link aligned as async Settings sections above it load.
        if (target && initialAnchor) scrollToHeading(area, target, "instant", false);
      } else {
        updateActive();
      }
    });
    let initialAnchor = Boolean(location.hash);
    function stopFollowingInitialAnchor() { initialAnchor = false; }

    const mutations = new MutationObserver(updateTargets);
    mutations.observe(area, { subtree: true, childList: true, attributes: true, attributeFilter: ["id"] });
    for (const { id } of settingsSections) {
      const section = findTarget(area, id);
      if (section) resize.observe(section);
    }
    updateTargets();
    if (initialAnchor) followHash(true);

    area.addEventListener("scroll", updateActive, { passive: true });
    area.addEventListener("wheel", resumeScrollTracking, { passive: true });
    area.addEventListener("touchmove", resumeScrollTracking, { passive: true });
    area.addEventListener("pointerdown", handleScrollbar);
    area.addEventListener("keydown", handleKeyboard);
    document.addEventListener("pointerdown", stopFollowingInitialAnchor);
    document.addEventListener("keydown", stopFollowingInitialAnchor);
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      mutations.disconnect();
      resize.disconnect();
      area.removeEventListener("scroll", updateActive);
      area.removeEventListener("wheel", resumeScrollTracking);
      area.removeEventListener("touchmove", resumeScrollTracking);
      area.removeEventListener("pointerdown", handleScrollbar);
      area.removeEventListener("keydown", handleKeyboard);
      document.removeEventListener("pointerdown", stopFollowingInitialAnchor);
      document.removeEventListener("keydown", stopFollowingInitialAnchor);
      window.removeEventListener("hashchange", handleHashChange);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  function navigate(id: string, focus: boolean) {
    const area = document.getElementById("settings-scroll");
    const target = area && findTarget(area, id);
    if (!area || !target) return;
    waitingForAnchor.current = null;
    pinned.current = true;
    if (location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    select(id);
    scrollToHeading(area, target, matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", focus);
    return target;
  }

  function navigateLink(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (navigate(id, true)) event.preventDefault();
  }

  let sectionId = active;
  for (let parent = parents.get(sectionId); parent; parent = parents.get(sectionId)) sectionId = parent;

  function link({ id, label }: SettingsHeading, compact = false) {
    const current = compact ? active === id : sectionId === id;
    return (
      <a href={`#${id}`} aria-current={active === id ? "location" : undefined}
        onClick={(event) => navigateLink(event, id)}
        className={cn(
          "flex items-center gap-2 rounded-md px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          compact ? "min-h-8 text-xs" : "min-h-9 text-sm",
          current ? "bg-accent font-semibold text-accent-foreground" : "font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        )}>
        {label}
        {!compact && <UnsavedSettingsDot sectionId={id} />}
      </a>
    );
  }

  function shortcuts(items: readonly SettingsHeading[]) {
    const targets = items.filter(({ id }) => available.includes(id));
    if (!targets.length) return null;
    return (
      <ul className="mt-0.5 ml-2 space-y-0.5 border-l pl-2">
        {targets.map((heading) => (
          <li key={heading.id}>
            {link(heading, true)}
            {heading.children && shortcuts(heading.children)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <nav aria-label="Settings sections" className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      <ul className="hidden space-y-1 lg:block">
        {settingsSections.map((heading) => (
          <li key={heading.id}>
            {link(heading)}
            {sectionId === heading.id && shortcuts(heading.children)}
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-b pb-2 lg:hidden">
        <label htmlFor="settings-section-picker" className="text-sm font-medium">Jump to section</label>
        <Select value={sectionId} onOpenChange={(open) => { pickerOpen.current = open; }}
          onValueChange={(id) => {
            const target = navigate(id, false);
            if (pickerOpen.current) pickerTarget.current = target ?? null;
          }}>
          <SelectTrigger id="settings-section-picker" className="h-11 min-w-0 bg-card shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="w-[var(--radix-select-trigger-width)]" onCloseAutoFocus={(event) => {
            if (!pickerTarget.current) return;
            // After a jump, tab into the destination instead of returning to the picker.
            event.preventDefault();
            pickerTarget.current.focus({ preventScroll: true });
            pickerTarget.current = null;
          }}>
            {settingsSections.map(({ id, label }) => (
              <SelectItem key={id} value={id} textValue={label} className="min-h-11">
                <span className="inline-flex items-center gap-2">{label}<UnsavedSettingsDot sectionId={id} /></span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </nav>
  );
}
