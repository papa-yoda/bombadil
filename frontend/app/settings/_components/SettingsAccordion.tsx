import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export default function SettingsAccordion({ title, description, id, children, defaultOpen = false }: {
  title: string;
  description?: string;
  id?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={defaultOpen} className="min-w-0 rounded-lg border bg-card [&[open]>summary]:rounded-b-none [&[open]>summary>svg]:rotate-180">
      <summary id={id} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="block min-w-0">
          <span className="block text-sm font-semibold">{title}</span>
          {description && <span className="block text-sm text-muted-foreground">{description}</span>}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform" />
      </summary>
      <div className="min-w-0 space-y-4 border-t p-4">{children}</div>
    </details>
  );
}
