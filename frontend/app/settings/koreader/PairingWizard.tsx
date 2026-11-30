"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  approveKOReaderPairing, checkKOReaderPairing, createKOReaderPairingCode, getKOReaderPairingRequests,
  type KOReaderDevice, type KOReaderPairingRequest,
} from "@/lib/api";

export type ReaderPermission = "ebook_delivery" | "highlight_uploads";
type Permissions = Pick<KOReaderDevice, ReaderPermission>;

const pluginPath = "/api/koreader";
const subscribe = () => () => {};
const getPluginAddress = () => window.location.origin + pluginPath;

export default function PairingWizard({ feature, onClose, onVerified, onApply }: {
  feature: ReaderPermission | null;
  onClose: () => void;
  onVerified: (id: number) => Promise<KOReaderDevice>;
  onApply: (id: number, permissions: Permissions) => void;
}) {
  const [pairing, setPairing] = useState<Awaited<ReturnType<typeof createKOReaderPairingCode>> | null>(null);
  const [reader, setReader] = useState<KOReaderDevice | null>(null);
  const [requests, setRequests] = useState<KOReaderPairingRequest[] | null>(null);
  const [serverOverride, setServerOverride] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Permissions>({
    ebook_delivery: feature === "ebook_delivery", highlight_uploads: feature === "highlight_uploads",
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const address = useSyncExternalStore(subscribe, getPluginAddress, () => pluginPath);
  const server = (serverOverride ?? address).trim().replace(/\/+$/, "");
  const validServer = /^https?:\/\/[a-zA-Z0-9.\[\]:-]+\/api\/koreader$/.test(server);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify this reader.");
    } finally {
      setBusy(false);
    }
  }

  function generate() {
    void run(async () => { setPairing(await createKOReaderPairingCode()); });
  }

  function verify() {
    if (!pairing) return;
    void run(async () => {
      const { device_id } = await checkKOReaderPairing(pairing.code);
      if (device_id === null) {
        setMessage("This code has not been used yet. Pair in KOReader, then check again.");
        return;
      }
      setReader(await onVerified(device_id));
    });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>Pair a KOReader device</DialogTitle>
          <DialogDescription>{reader
            ? "Connection verified. Choose which features to enable for this reader."
            : "Start pairing on the reader, then approve its request here."}</DialogDescription>
        </DialogHeader>
        {reader ? (
          <fieldset className="space-y-2">
            <legend className="mb-2 break-words font-medium">{reader.name}</legend>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" checked={permissions.ebook_delivery}
                onChange={(event) => setPermissions({ ...permissions, ebook_delivery: event.target.checked })} />
              Ebook delivery
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" checked={permissions.highlight_uploads}
                onChange={(event) => setPermissions({ ...permissions, highlight_uploads: event.target.checked })} />
              Highlight uploads
            </label>
          </fieldset>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="plugin-server-address">Server address for the reader</Label>
              <Input id="plugin-server-address" type="url" value={serverOverride ?? address}
                onChange={(event) => setServerOverride(event.target.value)} />
              <p className="text-sm text-muted-foreground">
                For a self-signed certificate, use your server’s LAN address over HTTP on trusted Wi-Fi.
              </p>
              {validServer && (
                <Button asChild variant="outline">
                  <a href={`/api/koreader/plugin.zip?server=${encodeURIComponent(server)}`} download>Download preconfigured plugin</a>
                </Button>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              Extract the plugin into KOReader’s plugins folder, replacing the previous version, and restart KOReader.
              On the reader, choose Tools → Reading Tracker → Pair reader. The plugin menu still uses the Reading Tracker name.
            </p>
            <Button type="button" className="justify-self-start" disabled={busy}
              onClick={() => void run(async () => { setRequests(await getKOReaderPairingRequests()); })}>
              {requests === null ? "Find pairing requests" : "Refresh pairing requests"}
            </Button>
            {requests?.length === 0 && <p role="status" className="text-sm text-muted-foreground">
              No readers are waiting. Start pairing on your reader, then refresh.
            </p>}
            {!!requests?.length && (
              <ul className="space-y-2" aria-label="Waiting readers">
                {requests.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                    <span className="break-all text-sm">{entry.name} <strong className="ml-2 font-mono">{entry.code}</strong></span>
                    <Button type="button" variant="outline" disabled={busy} aria-label={`Approve reader ${entry.code}`}
                      onClick={() => void run(async () => {
                        const { device_id } = await approveKOReaderPairing(entry.id);
                        setReader(await onVerified(device_id));
                      })}>Approve matching code</Button>
                  </li>
                ))}
              </ul>
            )}
            <details className="rounded-md border p-3 text-sm">
              <summary className="cursor-pointer">Pair with a typed code</summary>
              <div className="mt-3 space-y-3">
                <p className="text-muted-foreground">For older plugins, choose Pair reader. For newer plugins, choose Pair with a typed code.</p>
                <Button type="button" variant="outline" disabled={busy} onClick={generate}>
                  {pairing ? "New code" : "Generate pairing code"}
                </Button>
                {pairing && (
                  <>
                    <Label htmlFor="reader-pairing-code">Single-use pairing code</Label>
                    <Input id="reader-pairing-code" readOnly value={pairing.code} onFocus={(event) => event.currentTarget.select()} />
                    <Button type="button" disabled={busy} onClick={verify}>Check connection</Button>
                  </>
                )}
              </div>
            </details>
          </>
        )}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          {reader && (
            <Button type="button" onClick={() => onApply(reader.id, permissions)}>Finish setup</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
