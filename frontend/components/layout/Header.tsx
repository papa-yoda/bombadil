"use client"

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { House, BarChart2, BookMarked, Inbox, List, Moon, Settings, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/lib/useTheme';
import GlobalBookSearch from './GlobalBookSearch';
import { Brand } from './Brand';
import { InboxBadge, useInbox } from './InboxStatus';
import { Button } from '@/components/ui/button';

const navItems = [
  { to: '/', label: 'Home', icon: House },
  { to: '/backlog', label: 'Backlog', icon: BookMarked },
  { to: '/lists', label: 'Lists', icon: List },
  { to: '/stats', label: 'Stats', icon: BarChart2 },
];

export function Header() {
  const pathname = usePathname();
  const { theme, toggle } = useTheme();
  const { unread } = useInbox();

  return (
    <header className="border-b bg-card sticky top-0 z-40 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 md:hidden">
        <Brand compact />
        <nav aria-label="Primary" className="flex items-center gap-1">
          {navItems.map(({ to, label, icon: Icon }) => {
            const isActive = to === '/' ? pathname === '/' : pathname.startsWith(to);
            return (
              <Link
                key={to}
                href={to}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  'flex flex-col items-center justify-center min-h-11 rounded-md px-1.5 py-1 sm:px-2 transition-colors',
                  isActive ? 'bg-accent text-primary' : 'text-muted-foreground hover:text-accent-foreground'
                )}
              >
                <Icon aria-hidden="true" strokeWidth={1.75} className="size-4" />
                <span className="text-[11px] font-medium mt-0.5">{label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
      <GlobalBookSearch className="col-span-2 col-start-1 row-start-2 w-full md:col-span-1 md:row-start-1" />
      <div className="col-start-2 row-start-1 flex items-center">
        <Button asChild variant="ghost" size="icon" className="md:hidden">
          <Link href="/settings" aria-label="Settings" aria-current={pathname.startsWith("/settings") ? "page" : undefined} className="aria-[current=page]:bg-accent aria-[current=page]:text-primary"><Settings /></Link>
        </Button>
        <Button asChild variant="ghost" size="icon">
          <Link href="/sync" aria-current={pathname === "/sync" ? "page" : undefined}
            aria-label={unread ? `Inbox, ${unread} unread` : "Inbox"} className={cn("relative", pathname === "/sync" && "bg-accent text-accent-foreground")}>
            <Inbox />
            <InboxBadge count={unread} className="absolute right-0 top-0" />
          </Link>
        </Button>
        <Button variant="ghost" size="icon" onClick={toggle} aria-label="Toggle theme">
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </div>
    </header>
  );
}
