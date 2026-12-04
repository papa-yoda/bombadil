"use client";

import { Copy } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import FeatureCard from "../_components/FeatureCard";
import { isLoopbackAddress, useReaderAddress } from "./readerAddress";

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
        <div className="relative">
          <Input ref={input} id="kosync-server-address" className="min-h-12 min-w-0 pr-12"
            readOnly value={serverAddress} onFocus={(event) => event.currentTarget.select()} />
          <Button type="button" variant="ghost" size="icon" className="absolute right-0.5 top-1/2 size-11 -translate-y-1/2 text-muted-foreground"
            aria-label="Copy sync server address" title="Copy address" disabled={!serverAddress} onClick={() => void copyAddress()}>
            <Copy aria-hidden="true" />
          </Button>
        </div>
        {isLoopbackAddress(serverAddress) && <p className="text-sm text-muted-foreground">
          Open Bombadil at an address your reader can reach, then copy the sync address.
        </p>}
        <p role="status" className={copyStatus ? "text-sm text-muted-foreground" : "sr-only"}>{copyStatus}</p>
      </div>
      {children}
    </FeatureCard>
  );
}
