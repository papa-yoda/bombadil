"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getKOReaderSettings, sendEbookToKOReader, type KOReaderSettings } from "@/lib/api";

export default function SendToKOReader({ bookId }: { bookId: number }) {
  const [settings, setSettings] = useState<KOReaderSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getKOReaderSettings().then((result) => {
      if (active) setSettings(result);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const devices = settings?.devices.filter((device) => device.ebook_delivery) ?? [];
  if (!devices.length) return null;

  const selected = devices.length === 1 ? devices[0] : devices.find((device) => String(device.id) === deviceId);

  async function send() {
    if (!selected || sending) return;

    setSending(true);
    setMessage("");
    setError("");
    try {
      await sendEbookToKOReader(bookId, selected.id);
      setMessage(`Queued for ${selected.name}. It downloads when KOReader is active and online.`);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue this ebook.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-2">
      <Dialog open={open} onOpenChange={(nextOpen) => {
        if (sending) return;
        if (nextOpen) {
          setDeviceId("");
          setError("");
        }
        setOpen(nextOpen);
      }}>
        <DialogTrigger asChild>
          <Button type="button" size="sm" variant="outline">Send to device</Button>
        </DialogTrigger>
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
          <DialogHeader>
            <DialogTitle>Send to device</DialogTitle>
            <DialogDescription className="break-words">
              {devices.length === 1 ? `Send this ebook to ${devices[0].name}?` : "Choose a KOReader device for this ebook."}
            </DialogDescription>
          </DialogHeader>
          {devices.length > 1 && (
            <Select value={deviceId} onValueChange={setDeviceId} disabled={sending}>
              <SelectTrigger aria-label="KOReader device">
                <SelectValue placeholder="Select a device" />
              </SelectTrigger>
              <SelectContent>
                {devices.map(({ id, name }) => <SelectItem key={id} value={String(id)}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={sending}>Cancel</Button>
            </DialogClose>
            <Button type="button" disabled={!selected || sending} onClick={() => void send()}>
              {sending ? "Queuing…" : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    </div>
  );
}
