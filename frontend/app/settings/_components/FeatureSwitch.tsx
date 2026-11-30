"use client";

import { cn } from "@/lib/utils";

export default function FeatureSwitch({
  label, checked, disabled, onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex h-11 w-12 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
    >
      <span className={cn(
        "relative h-5 w-9 rounded-full border transition-colors motion-reduce:transition-none",
        checked ? "border-primary bg-primary" : "border-muted-foreground/40 bg-muted",
      )}>
        <span className={cn(
          "absolute left-0.5 top-0.5 size-3.5 rounded-full transition-transform motion-reduce:transition-none",
          checked ? "translate-x-4 bg-primary-foreground" : "bg-muted-foreground",
        )} />
      </span>
    </button>
  );
}
