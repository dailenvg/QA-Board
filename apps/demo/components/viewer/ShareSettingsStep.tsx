"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { REVIEW_WINDOW_LABELS } from "@/lib/share/review-window";
import type { Result } from "@/lib/store/store";
import type { ProjectShare } from "@/lib/store/types";
import { useNow } from "@/lib/use-now";
import { ExtendReviewGroup } from "./ExtendReviewGroup";
import { ReplaceExtensionTile } from "./ReplaceExtensionTile";
import { ReviewWindowControl } from "./ReviewWindowControl";
import { replaceExtensionNote, reviewWindowSummary } from "./review-window-summary";
import type { SettingsFocus, ShareReview } from "./share-review";
import { SharePasswordControl } from "./SharePasswordControl";
import { SharePauseControl } from "./SharePauseControl";
import { ShareSignOffControl } from "./ShareSignOffControl";
import { ShareStep } from "./ShareStep";

interface ShareSettingsStepProps {
  step: number | null;
  projectId: string;
  share: ProjectShare;
  review: ShareReview;
  onPasswordChange: (password: string | null) => Promise<Result>;
  /** The link is on its way out: nothing can change. */
  revoking: boolean;
  /**
   * What to focus as soon as it's on screen ("Go to settings"): at once where the step is
   * already showing, or when a phone's Settings tab has mounted it. Null: nothing asked.
   */
  focus: SettingsFocus | null;
  /** The focus asked for by `focus` has been given. */
  onFocused: () => void;
}

const SELECTED_WINDOW = '[role="radiogroup"] [role="radio"][tabindex="0"]';

/** What each focus asks for, in order: the first one on screen takes it. */
const FOCUS_TARGETS: Record<SettingsFocus, readonly string[]> = {
  window: [SELECTED_WINDOW],
  // A closed link always has a limit, so Extend is there; the window's choice stands in.
  extend: ["[data-extend]", SELECTED_WINDOW],
  pause: ['[data-testid="share-pause-switch"]'],
  // A finished review always has its Reopen, in the first row.
  reopen: ["[data-reopen]"],
};

/**
 * Step 2: the link's settings, as rows (U9): the client's sign-off (while a
 * client has finished, or there's history), its review window (with Extend,
 * and the question before a window replaces an extension), Pause, and its
 * password. Each row says what the link does now: finished, paused or not.
 */
export function ShareSettingsStep({
  step,
  projectId,
  share,
  review,
  onPasswordChange,
  revoking,
  focus,
  onFocused,
}: ShareSettingsStepProps) {
  const now = useNow();
  const root = useRef<HTMLDivElement>(null);
  /** Asks for the window's selected choice to take focus once it has rendered (the tile, No limit). */
  const [windowFocus, setWindowFocus] = useState(0);
  const paused = share.commentsPausedAt !== undefined;
  const finishedBy = share.signOff?.name ?? null;
  const signOffs = Boolean(share.signOff) || (share.signOffCount ?? 0) > 0;
  const pending = review.pendingWindow;

  // Runs on mount too, so a phone's Settings tab takes focus once its panel exists, after the
  // Invite tab's exit, with or without reduced motion.
  useEffect(() => {
    if (!focus) return;
    const targets = FOCUS_TARGETS[focus].map((selector) =>
      root.current?.querySelector<HTMLElement>(selector),
    );
    targets.find(Boolean)?.focus();
    onFocused();
  }, [focus, onFocused]);

  useEffect(() => {
    if (windowFocus > 0) root.current?.querySelector<HTMLElement>(SELECTED_WINDOW)?.focus();
  }, [windowFocus]);

  const extend = async (by: Parameters<ShareReview["onExtend"]>[0]) => {
    // The buttons leave with No limit: focus goes to the choice the window now has.
    if ((await review.onExtend(by)) === "no-limit") setWindowFocus((count) => count + 1);
  };

  return (
    // display: contents: only a handle for finding what to focus; the step lays out as before.
    <div ref={root} className="contents">
      <ShareStep step={step} title="Settings" testId="share-settings-step">
        {signOffs ? (
          <ShareSignOffControl
            projectId={projectId}
            share={share}
            status={review.signOffStatus}
            onReopen={review.onReopen}
            disabled={revoking}
          />
        ) : null}
        <ReviewWindowControl
          value={review.window}
          onChange={review.onWindowChange}
          summary={
            <span data-testid="review-window">
              {reviewWindowSummary(
                {
                  endsAt: share.reviewEndsAt,
                  extended: share.extendedUntil !== undefined,
                  paused,
                  finishedBy,
                },
                now,
              )}
            </span>
          }
          saving={review.savingWindow}
          error={review.windowError}
          status={review.windowStatus}
          disabled={revoking}
          layoutId="share-review-window-thumb"
        >
          {/* Always present (sr-only, out of the row's flex flow), so the tile's question is heard
              when it arrives and again for each choice arrowed to (D37, U22). */}
          <p role="status" className="sr-only" data-testid="replace-extension-status">
            {pending && share.extendedUntil !== undefined
              ? replaceExtensionNote(REVIEW_WINDOW_LABELS[pending], share.extendedUntil)
              : ""}
          </p>
          <AnimatePresence initial={false}>
            {pending && share.extendedUntil !== undefined ? (
              <ReplaceExtensionTile
                key="replace-extension"
                choice={REVIEW_WINDOW_LABELS[pending]}
                extendedUntil={share.extendedUntil}
                onReplace={() => {
                  review.onReplaceExtension();
                  setWindowFocus((count) => count + 1);
                }}
                onKeep={() => {
                  review.onKeepExtension();
                  setWindowFocus((count) => count + 1);
                }}
              />
            ) : null}
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {share.reviewEndsAt === null ? null : (
              <ExtendReviewGroup
                key="extend"
                extending={review.extending}
                error={review.extendError}
                onExtend={(by) => void extend(by)}
                disabled={revoking}
              />
            )}
          </AnimatePresence>
        </ReviewWindowControl>
        <SharePauseControl
          pausedAt={share.commentsPausedAt}
          finished={finishedBy !== null}
          saving={review.pausing}
          status={review.pauseStatus}
          error={review.pauseError}
          onChange={review.onPause}
          disabled={revoking}
        />
        <SharePasswordControl
          passwordSetAt={share.passwordSetAt}
          onChange={onPasswordChange}
          disabled={revoking}
        />
      </ShareStep>
    </div>
  );
}
