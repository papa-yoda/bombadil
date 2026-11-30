"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { settingsSections } from "../sections";

function scrollToSection(area: HTMLElement, section: HTMLElement, behavior: ScrollBehavior) {
  area.scrollTo({
    top: area.scrollTop + section.getBoundingClientRect().top - area.getBoundingClientRect().top - 4,
    behavior,
  });
}

export default function SettingsNavigation() {
  const [active, setActive] = useState<string>(settingsSections[0].id);
  const followInitialAnchor = useRef(true);

  useEffect(() => {
    const area = document.getElementById("settings-scroll");
    if (!area) return;
    const sections = settingsSections.map(({ id }) => document.getElementById(id));
    let frame: number | undefined;

    function updateActive() {
      if (!area || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const offset = area.getBoundingClientRect().top + 16;
        const last = sections.findLast((section) => section && section.getBoundingClientRect().top <= offset);
        const atBottom = area.scrollTop > 0 && area.scrollHeight - area.clientHeight - area.scrollTop < 2;
        setActive(atBottom ? settingsSections[settingsSections.length - 1].id : (last?.id ?? settingsSections[0].id));
      });
    }

    function followHash() {
      const target = sections.find((section) => section && `#${section.id}` === location.hash);
      if (area && target) scrollToSection(area, target, "instant");
      updateActive();
    }

    function stopFollowingInitialAnchor() {
      followInitialAnchor.current = false;
    }

    const resize = new ResizeObserver(() => {
      if (followInitialAnchor.current) followHash();
      else updateActive();
    });
    for (const section of sections) if (section) resize.observe(section);
    followHash();

    area.addEventListener("scroll", updateActive, { passive: true });
    area.addEventListener("wheel", stopFollowingInitialAnchor, { passive: true });
    area.addEventListener("pointerdown", stopFollowingInitialAnchor);
    area.addEventListener("keydown", stopFollowingInitialAnchor);
    window.addEventListener("hashchange", followHash);
    return () => {
      resize.disconnect();
      area.removeEventListener("scroll", updateActive);
      area.removeEventListener("wheel", stopFollowingInitialAnchor);
      area.removeEventListener("pointerdown", stopFollowingInitialAnchor);
      area.removeEventListener("keydown", stopFollowingInitialAnchor);
      window.removeEventListener("hashchange", followHash);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <nav
      aria-label="Settings sections"
      className="flex min-w-0 gap-1 overflow-x-auto border-b pb-1 lg:flex-col lg:self-start lg:border-0"
    >
      {settingsSections.map(({ id, label }) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={active === id ? "location" : undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const area = document.getElementById("settings-scroll");
            const target = document.getElementById(id);
            if (!area || !target) return;
            event.preventDefault();
            followInitialAnchor.current = false;
            if (location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
            target.focus({ preventScroll: true });
            scrollToSection(area, target, matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
            setActive(id);
          }}
          className={cn(
            "flex min-h-11 shrink-0 items-center rounded-md px-1.5 text-xs font-medium sm:px-2 sm:text-sm lg:px-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            active === id ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
