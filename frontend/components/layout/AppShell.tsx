"use client"

import Sidebar from '../Sidebar';
import { InboxStatus } from './InboxStatus';
import { Header } from './Header';
import { TooltipProvider } from '@/components/ui/tooltip';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <InboxStatus>
        <div className="flex h-dvh overflow-hidden bg-background">
          <Sidebar />
          <div className="flex flex-col flex-1 overflow-hidden">
            <Header />
            <main className="flex-1 overflow-hidden">
              {children}
            </main>
          </div>
        </div>
      </InboxStatus>
    </TooltipProvider>
  );
}
