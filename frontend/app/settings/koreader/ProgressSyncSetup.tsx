"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import FeatureCard from "../_components/FeatureCard";
import { isLoopbackAddress, ReaderAddressGuidance, useReaderAddress } from "./readerAddress";

export default function ProgressSyncSetup({ enabled, onChange, showAutomationWhenDisabled, children }: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  showAutomationWhenDisabled: boolean;
  children: ReactNode;
}) {
  const serverAddress = useReaderAddress("/api/kosync");
  const input = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState("");

  async function copyAddress() {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(serverAddress);
        setCopyStatus("Sync address copied.");
        return;
      }
    } catch {
      // The browser may still allow copying from a selected field.
    }
    input.current?.focus();
    input.current?.select();
    try {
      if (document.execCommand("copy")) {
        setCopyStatus("Sync address copied.");
        return;
      }
    } catch {
      // Leave the address selected so it can be copied manually.
    }
    setCopyStatus("Copy the selected address using your browser’s copy command.");
  }

  return (
    <FeatureCard
      id="progress-sync-heading"
      title="Progress sync"
      description="Sync reading position between devices."
      info="In KOReader, open Progress sync, choose Custom sync server, and enter this address. Register or sign in from KOReader. The reader must be able to reach the address."
      toggle={{ checked: enabled, onChange }}
      footer={!enabled && showAutomationWhenDisabled && <div className="border-t p-4">{children}</div>}
    >
      <div className="min-w-0 space-y-2">
        <Label htmlFor="kosync-server-address">Sync server address</Label>
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
          <Input ref={input} id="kosync-server-address" className="min-h-11 min-w-0"
            readOnly value={serverAddress} onFocus={(event) => event.currentTarget.select()} />
          <Button type="button" variant="outline" className="min-h-11 shrink-0" disabled={!serverAddress}
            onClick={() => void copyAddress()}>Copy address</Button>
        </div>
        {isLoopbackAddress(serverAddress) && <ReaderAddressGuidance>
          Open Bombadil at that address, then copy the sync URL here.
        </ReaderAddressGuidance>}
        <p role="status" className={copyStatus ? "text-sm text-muted-foreground" : "sr-only"}>{copyStatus}</p>
      </div>
      <Button asChild variant="outline"><Link href="/sync">Open Inbox</Link></Button>
      {children}
    </FeatureCard>
  );
}
