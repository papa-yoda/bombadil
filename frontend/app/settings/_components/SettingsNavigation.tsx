"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { settingsSections, type SettingsHeading } from "../sections";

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
  const mobileNav = useRef<HTMLDivElement>(null);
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

    function followHash() {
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
        scrollToHeading(area, target, "instant", false);
      }
    }

    function updateTargets() {
      if (!area) return;
      const ids = headings.flatMap(({ id }) => findTarget(area, id) ? [id] : []);
      setAvailable((current) => current.join(" ") === ids.join(" ") ? current : ids);
      const pending = waitingForAnchor.current;
      if (pending && ids.includes(pending)) {
        followHash();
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
    if (initialAnchor) followHash();

    area.addEventListener("scroll", updateActive, { passive: true });
    area.addEventListener("wheel", resumeScrollTracking, { passive: true });
    area.addEventListener("touchmove", resumeScrollTracking, { passive: true });
    area.addEventListener("pointerdown", handleScrollbar);
    area.addEventListener("keydown", handleKeyboard);
    document.addEventListener("pointerdown", stopFollowingInitialAnchor);
    document.addEventListener("keydown", stopFollowingInitialAnchor);
    window.addEventListener("hashchange", followHash);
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
      window.removeEventListener("hashchange", followHash);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  function navigate(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const area = document.getElementById("settings-scroll");
    const target = area && findTarget(area, id);
    if (!area || !target) return;
    event.preventDefault();
    waitingForAnchor.current = null;
    pinned.current = true;
    if (location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    select(id);
    scrollToHeading(area, target, matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", true);
  }

  function link({ id, label }: SettingsHeading, compact = false) {
    return (
      <a href={`#${id}`} aria-current={active === id ? "location" : undefined}
        onClick={(event) => navigate(event, id)}
        className={cn(
          "flex shrink-0 items-center rounded-md px-2 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          compact ? "min-h-8 text-xs" : "min-h-11 text-sm lg:min-h-9",
          active === id ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        )}>
        {label}
      </a>
    );
  }

  function sidebar(items: readonly SettingsHeading[], nested = false) {
    return (
      <ul className={nested ? "ml-2 space-y-0.5 border-l pl-2" : "space-y-1"}>
        {items.filter(({ id }) => available.includes(id)).map((heading) => (
          <li key={heading.id}>
            {link(heading, nested)}
            {heading.children?.some(({ id }) => available.includes(id)) && sidebar(heading.children, true)}
          </li>
        ))}
      </ul>
    );
  }

  let sectionId = active;
  for (let parent = parents.get(sectionId); parent; parent = parents.get(sectionId)) sectionId = parent;
  const section = settingsSections.find(({ id }) => id === sectionId);
  const children = (section?.children ?? []).flatMap((heading: SettingsHeading) => [heading, ...(heading.children ?? [])])
    .filter(({ id }) => available.includes(id));

  useEffect(() => {
    for (const id of new Set([sectionId, active])) {
      const link = mobileNav.current?.querySelector<HTMLElement>(`a[href="#${id}"]`);
      const row = link?.closest("ul");
      if (!link || !row?.clientWidth) continue;
      const item = link.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left;
      if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right;
    }
  }, [active, sectionId]);

  return (
    <nav aria-label="Settings sections" className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      <div className="hidden lg:block">{sidebar(settingsSections)}</div>
      <div ref={mobileNav} className="min-w-0 border-b pb-1 lg:hidden">
        <ul className="flex gap-1 overflow-x-auto">
          {settingsSections.map((heading) => <li key={heading.id} className="shrink-0 whitespace-nowrap">{link(heading)}</li>)}
        </ul>
        {children.length > 0 && (
          <ul aria-label={section?.label} className="flex gap-1 overflow-x-auto">
            {children.map((heading) => <li key={heading.id} className="shrink-0 whitespace-nowrap">{link(heading)}</li>)}
          </ul>
        )}
      </div>
    </nav>
  );
}
