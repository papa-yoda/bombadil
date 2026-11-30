"use client";

import { useState, type ReactNode } from "react";
import { Portal } from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export default function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onPointerDown={(event) => {
            if (event.pointerType === "touch") {
              event.preventDefault();
              setOpen(!open);
            }
          }}
        >
          <Info aria-hidden="true" className="size-4" />
        </button>
      </TooltipTrigger>
      <Portal>
        <TooltipContent className="z-[60] max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal break-words p-3 text-sm leading-relaxed">
          {children}
        </TooltipContent>
      </Portal>
    </Tooltip>
  );
}
