"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getIntegrations, type IntegrationId, type IntegrationSettings } from "@/lib/api";
import IntegrationCard from "./IntegrationCard";

export default function FolderIntegration({
  id, name, connection, description, disabledDescription, onSaved, children,
}: {
  id: IntegrationId;
  name: string;
  connection: string;
  description: string;
  disabledDescription: string;
  onSaved?: () => Promise<void>;
  children?: ReactNode | ((validFolder: boolean) => ReactNode);
}) {
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getIntegrations().then((result) => {
      if (active) setSettings(result[id]);
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : "Could not load folder settings.");
    });
    return () => { active = false; };
  }, [id]);

  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!settings) return <p role="status" className="text-sm text-muted-foreground">Loading folder settings…</p>;

  return (
    <IntegrationCard
      id={id}
      name={name}
      connection={connection}
      description={description}
      disabledDescription={disabledDescription}
      initialSettings={settings}
      onSaved={onSaved}
    >
      {children}
    </IntegrationCard>
  );

}
