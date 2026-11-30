"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import FeatureCard from "../_components/FeatureCard";

const syncPath = "/api/kosync";
const subscribe = () => () => {};
const getServerAddress = () => window.location.origin + syncPath;

export default function ProgressSyncSetup({ enabled, onChange, children }: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  children: ReactNode;
}) {
  const serverAddress = useSyncExternalStore(subscribe, getServerAddress, () => syncPath);

  return (
    <FeatureCard
      id="progress-sync-heading"
      title="Progress sync"
      description="Sync reading position between devices."
      info="In KOReader, open Progress sync, choose Custom sync server, and enter this address. Register or sign in from KOReader. The reader must be able to reach the address."
      toggle={{ checked: enabled, onChange }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48 space-y-2">
          <Label htmlFor="kosync-server-address">Sync server address</Label>
          <Input id="kosync-server-address" readOnly value={serverAddress} onFocus={(event) => event.currentTarget.select()} />
        </div>
        <Button asChild variant="outline"><Link href="/sync">Open Inbox</Link></Button>
      </div>
      {children}
    </FeatureCard>
  );
}
