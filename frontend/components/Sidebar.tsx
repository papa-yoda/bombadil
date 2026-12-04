"use client";

import { House, BarChart2, BookMarked, List, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Brand } from "@/components/layout/Brand";

const NAV = [
  { href: "/", label: "Home", icon: House },
  { href: "/backlog", label: "Backlog", icon: BookMarked },
  { href: "/lists", label: "Lists", icon: List },
  { href: "/stats", label: "Statistics", icon: BarChart2 },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="brand-rail hidden md:flex w-56 flex-shrink-0 h-screen sticky top-0 bg-sidebar text-sidebar-foreground flex-col">
      <div className="px-5 pt-6 pb-5">
        <Brand />
      </div>
      <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center min-h-11 gap-3 rounded-md px-3 py-2.5 text-sm leading-5 transition-colors",
                active
                  ? "bg-sidebar-active font-semibold text-sidebar-active-foreground"
                  : "font-medium text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground"
              )}
            >
              <Icon aria-hidden="true" strokeWidth={1.75} className="size-[18px] shrink-0" />
              {label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
