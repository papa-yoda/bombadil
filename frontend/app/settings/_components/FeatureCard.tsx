import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import FeatureSwitch from "./FeatureSwitch";
import InfoTip from "./InfoTip";

export default function FeatureCard({
  id, title, description, info, toggle, actions, children, footer, nested,
}: {
  id: string;
  title: string;
  description?: string;
  info?: ReactNode;
  toggle?: { checked: boolean; disabled?: boolean; onChange: (enabled: boolean) => void };
  actions?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  nested?: boolean;
}) {
  const Heading = nested ? "h4" : "h3";

  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-3">
        <div className={cn("min-w-0 flex-1", actions && "basis-44")}>
          <div className="flex items-center gap-1">
            <Heading id={id} tabIndex={-1} className={cn("rounded-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring", !nested && "text-base")}>{title}</Heading>
            {info && <InfoTip label={title}>{info}</InfoTip>}
          </div>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions}
        {toggle && <FeatureSwitch label={title} {...toggle} />}
      </div>
      {children && (!toggle || toggle.checked) && (
        <div className="min-w-0 space-y-4 border-t p-4">{children}</div>
      )}
      {footer}
    </section>
  );
}
