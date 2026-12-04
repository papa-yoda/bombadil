"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const subscribe = () => () => {};
const getOrigin = () => window.location.origin;
const getServerOrigin = () => "";

export function useReaderAddress(path: string) {
  const origin = useSyncExternalStore(subscribe, getOrigin, getServerOrigin);
  return origin ? origin + path : "";
}

export function isLoopbackAddress(address: string) {
  try {
    const hostname = new URL(address).hostname.replace(/\.$/, "");
    return hostname === "localhost" || hostname.endsWith(".localhost")
      || /^127(?:\.\d+){3}$/.test(hostname) || hostname === "[::1]";
  } catch {
    return false;
  }
}

export function ReaderAddressGuidance({ children }: { children: ReactNode }) {
  return (
    <p className="text-sm text-muted-foreground">
      A loopback address makes a separate KOReader device connect to itself. On a trusted local network, use the
      Bombadil server’s LAN hostname or IP address and its web port. {children}
    </p>
  );
}
