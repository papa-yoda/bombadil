export interface SettingsHeading {
  id: string;
  label: string;
  children?: readonly SettingsHeading[];
}

export const settingsSections = [
  {
    id: "ai", label: "AI Integration",
    children: [{
      id: "ai-features-heading", label: "AI features",
      children: [
        { id: "model-providers", label: "Model providers" },
        {
          id: "advanced-ai-settings", label: "Advanced AI settings",
          children: [
            { id: "ai-prompt-heading", label: "Book lookup" },
            { id: "ai-similar_prompt-heading", label: "Similar books" },
          ],
        },
      ],
    }],
  },
  { id: "library", label: "File Storage", children: [{ id: "ebook-library", label: "Calibre library" }] },
  {
    id: "koreader", label: "KOReader",
    children: [
      {
        id: "progress-sync-heading", label: "Progress sync",
        children: [{ id: "progress-automation-heading", label: "Progress automation" }],
      },
      {
        id: "readers-heading", label: "Paired readers",
        children: [{ id: "manage-readers", label: "Manage readers" }],
      },
    ],
  },
  {
    id: "highlight-export", label: "Highlight Export",
    children: [{
      id: "obsidian", label: "Markdown files",
      children: [
        { id: "obsidian-sync", label: "Sync" },
      ],
    }],
  },
  { id: "appearance", label: "Appearance", children: [{ id: "theme-heading", label: "Color theme" }] },
] as const satisfies readonly SettingsHeading[];
