"use client";

import { useSyncExternalStore } from "react";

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
