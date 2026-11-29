"use client";

import { useId } from "react";
import { FieldError } from "../ui/FieldError";
import { Switch } from "../ui/Switch";
import { pauseSummary } from "./review-window-summary";
import { ShareSettingRow } from "./ShareSettingRow";

interface SharePauseControlProps {
  /** Since when comments are paused (epoch ms); undefined while the link takes them. */
  pausedAt: number | undefined;
  /** A client finished the review: the switch does nothing (Reopen resumes), and says why. */
  finished: boolean;
  /** A change on its way to the server: the switch waits for the answer. */
  saving: boolean;
  /** What the last change came to, said for a moment ("Paused", "Resumed"); empty otherwise. */
  status: string;
  /** Why the last change didn't happen; null when it did. */
  error: string | null;
  onChange: (paused: boolean) => void;
  /** The link is on its way out (revoking): nothing can change. */
  disabled: boolean;
}

/**
 * Whether the link takes comments, as a settings row with a switch (on:
 * paused). The switch follows the server: it moves once the change is in,
 * and stays put when it fails, with why under the row. The summary says what
 * clients can do now; it also describes the switch. While the review is
 * finished the switch is inactive (D43), and the summary says why.
 */
export function SharePauseControl({
  pausedAt,
  finished,
  saving,
  status,
  error,
  onChange,
  disabled,
}: SharePauseControlProps) {
  const titleId = useId();
  const summaryId = useId();
  const errorId = useId();
  const paused = pausedAt !== undefined;
  return (
    <section aria-labelledby={titleId} className="flex w-full flex-col">
      <ShareSettingRow
        icon="pause"
        titleId={titleId}
        title="Pause comments"
        summary={<span data-testid="share-pause-state">{pauseSummary(pausedAt, finished)}</span>}
        summaryId={summaryId}
        testId="share-pause-row"
        aside={
          <div className="flex shrink-0 items-center gap-2">
            <p role="status" className="text-meta text-muted" data-testid="share-pause-status">
              {saving ? "Saving…" : status}
            </p>
            <Switch
              checked={paused}
              onChange={() => onChange(!paused)}
              labelledBy={titleId}
              describedBy={[summaryId, error ? errorId : null].filter(Boolean).join(" ")}
              inactive={saving || disabled || finished}
              testId="share-pause-switch"
            />
          </div>
        }
      >
        <FieldError id={errorId} message={error} />
      </ShareSettingRow>
    </section>
  );
}
