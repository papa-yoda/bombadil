"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSettingsSave } from "../_components/SettingsSave";
import InfoTip from "../_components/InfoTip";

export default function PromptEditor({
  id, title, value, defaultPrompt, disabled, onApply,
}: {
  id: string;
  title: string;
  value: string;
  defaultPrompt: string;
  disabled: boolean;
  onApply: (prompt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);

  const dirty = open && draft !== value;
  useSettingsSave(id, { label: title, dirty: false, editing: dirty, busy: open });

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setDraft(value);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 sm:h-9" disabled={disabled} aria-label={`Edit prompt for ${title}`}>
          Edit prompt
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-lg">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{title} prompt</DialogTitle>
          <DialogDescription>Customize the instructions sent to the model.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor={id}>Prompt</Label>
            <InfoTip label="the prompt editor">
              Leave the prompt blank to use the default. Apply your edit here, then select Save settings.
            </InfoTip>
          </div>
          <Textarea id={id} className="min-h-56 resize-y leading-relaxed" maxLength={6000}
            value={draft} onChange={(event) => setDraft(event.target.value)} />
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={() => setDraft(defaultPrompt)} disabled={draft === defaultPrompt}>Use default</Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" onClick={() => {
            if (dirty) onApply(draft);
            setOpen(false);
          }}>Apply to draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
