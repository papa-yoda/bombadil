import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { KOReaderAutomation } from "@/lib/api";
import SettingsAccordion from "../_components/SettingsAccordion";
import FeatureSwitch from "../_components/FeatureSwitch";
import InfoTip from "../_components/InfoTip";

const switches = [
  {
    key: "auto_link",
    label: "Automatically link matching documents",
    info: "Link progress when a synced document matches exactly one book in your library. Existing links keep receiving progress when this is off. Review ambiguous matches in the Inbox.",
  },
  {
    key: "show_untracked",
    label: "Show untracked books in the Inbox",
    info: "Review unmatched documents in the Inbox. Choose Add there to create a book.",
  },
  {
    key: "auto_start",
    label: "Automatically start books",
    info: "Move linked books from TBR or Up Next to Reading after confirmed activity.",
  },
  {
    key: "auto_finish",
    label: "Automatically finish books",
    info: "Mark a linked book Finished when confirmed progress reaches 100%.",
  },
] as const;

export default function ProgressAutomation({
  automation, onChange, activityWindowError, completionReviewError,
}: {
  automation: KOReaderAutomation;
  onChange: (automation: KOReaderAutomation) => void;
  activityWindowError?: string;
  completionReviewError?: string;
}) {
  return (
    <SettingsAccordion id="progress-automation-heading" title="Progress automation" description="Choose what happens after a reading update.">
      <div className="divide-y">
        {switches.map(({ key, label, info }) => (
          <div key={key} className="flex min-h-11 items-center justify-between gap-2 py-1">
            <div className="flex min-w-0 items-center text-sm">
              <span>{label}</span> <InfoTip label={label}>{info}</InfoTip>
            </div>
            <FeatureSwitch label={label} checked={automation[key]} onChange={(enabled) => onChange({ ...automation, [key]: enabled })} />
          </div>
        ))}
      </div>
      <SettingsAccordion title="Advanced thresholds">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <Label htmlFor="activity-window-minutes">Activity window (minutes)</Label>
              <InfoTip label="the activity window">An increase in progress confirms activity after this wait. Use 0 for no wait.</InfoTip>
            </div>
            <Input id="activity-window-minutes" type="number" min={0} max={1440} required aria-invalid={!!activityWindowError}
              aria-describedby={activityWindowError ? "activity-window-error" : undefined}
              value={Number.isNaN(automation.activity_window_minutes) ? "" : automation.activity_window_minutes}
              onChange={(event) => onChange({ ...automation, activity_window_minutes: event.target.valueAsNumber })} />
            {activityWindowError && <p id="activity-window-error" role="alert" className="text-sm text-destructive">{activityWindowError}</p>}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <Label htmlFor="completion-review-percent">Completion review (%)</Label>
              <InfoTip label="completion review">At this percentage, the Inbox offers to mark a linked book finished.</InfoTip>
            </div>
            <Input id="completion-review-percent" type="number" min={1} max={100} required aria-invalid={!!completionReviewError}
              aria-describedby={completionReviewError ? "completion-review-error" : undefined}
              value={Number.isNaN(automation.completion_review_percent) ? "" : automation.completion_review_percent}
              onChange={(event) => onChange({ ...automation, completion_review_percent: event.target.valueAsNumber })} />
            {completionReviewError && <p id="completion-review-error" role="alert" className="text-sm text-destructive">{completionReviewError}</p>}
          </div>
        </div>
      </SettingsAccordion>
    </SettingsAccordion>
  );
}
