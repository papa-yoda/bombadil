import SettingsSave, { SettingsSectionScope, UnsavedSettingsDot } from "./_components/SettingsSave";
import SettingsNavigation from "./_components/SettingsNavigation";
import AiSettings from "./ai/AiSettings";
import AppearanceSettings from "./appearance/AppearanceSettings";
import KOReaderSetup from "./koreader/KOReaderSetup";

import ObsidianSettings from "./obsidian/ObsidianSettings";
import { settingsSections } from "./sections";

const content = {
  ai: { description: "Manage providers and prompts.", component: <AiSettings /> },
  library: { description: "Download stored ebooks in Readest or KOReader.", component: <p>Add <a className="underline" href="/opds">/opds</a> on this server as an OPDS catalog in your reader.</p> },
  koreader: { description: "Set up progress sync, ebook delivery, and highlights.", component: <KOReaderSetup /> },
  "highlight-export": { description: "Export highlights and quotes as Markdown notes.", component: <ObsidianSettings /> },
  appearance: { description: "Choose a theme for this device.", component: <AppearanceSettings /> },
};

export default function SettingsPage() {
  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col px-4 pt-4 sm:px-6">
      <h1 className="mb-4 shrink-0 font-[family-name:var(--font-serif)] text-3xl font-semibold">Settings</h1>
      <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-3 lg:grid-cols-[12rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-8">
        <SettingsSave navigation={<SettingsNavigation />}>
          {settingsSections.map(({ id, label }) => (
            <SettingsSectionScope key={id} id={id}>
              <section
                id={id}
                aria-labelledby={`${id}-heading`}
                tabIndex={-1}
                className="scroll-mt-1 space-y-4 border-t px-1 pt-5 first:border-t-0 first:pt-0 focus-visible:outline-offset-[-2px]"
              >
                <header>
                  <h2 id={`${id}-heading`} className="flex items-center gap-2 font-[family-name:var(--font-serif)] text-2xl font-semibold">
                    {label}<UnsavedSettingsDot sectionId={id} />
                  </h2>
                  <p className="text-sm text-muted-foreground">{content[id].description}</p>
                </header>
                {content[id].component}
              </section>
            </SettingsSectionScope>
          ))}
        </SettingsSave>
      </div>
    </div>
  );
}
