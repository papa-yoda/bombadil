"use client"

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpen, BarChart2, BookMarked, Inbox, List, Moon, Settings, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/lib/useTheme';
import GlobalBookSearch from './GlobalBookSearch';
import { InboxBadge, useInbox } from './InboxStatus';
import { Button } from '@/components/ui/button';

const navItems = [
  { to: '/', label: 'Home', icon: BookOpen },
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
        {/* Mobile logo */}
        <div className="flex md:hidden items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-primary">
            <BookOpen className="h-4 w-4 text-primary-foreground" />
          </div>
          <span className="hidden min-[480px]:inline font-semibold text-foreground font-[family-name:var(--font-serif)]">Bombadil</span>
        </div>
        {/* Mobile nav */}
        <nav className="flex md:hidden items-center gap-1">
          {navItems.map(({ to, label, icon: Icon }) => {
            const isActive = to === '/' ? pathname === '/' : pathname.startsWith(to);
            return (
              <Link
                key={to}
                href={to}
                className={cn(
                  'flex flex-col items-center justify-center rounded-md px-1.5 py-1.5 sm:px-2 transition-colors',
                  isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-accent-foreground'
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="text-[10px] mt-0.5">{label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
      <GlobalBookSearch className="col-span-2 col-start-1 row-start-2 w-full md:col-span-1 md:row-start-1" />
      <div className="col-start-2 row-start-1 flex items-center">
        <Button asChild variant="ghost" size="icon" className="md:hidden">
          <Link href="/settings" aria-label="Settings"><Settings /></Link>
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
