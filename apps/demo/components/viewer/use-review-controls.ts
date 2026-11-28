"use client";

import { useState } from "react";
import type { Extension } from "@/lib/share/review-window";
import { extendReview, setCommentsPaused } from "@/lib/store/actions";
import { extendedStatus } from "./review-window-summary";
import { useFlashStatus } from "./use-flash-status";

export interface ReviewControls {
  /** The Extend on its way to the server; null while none is. */
  extending: Extension | null;
  extendError: string | null;
  /** The Review window row's last result, said for a moment. */
  windowStatus: string;
  /** Says a result in the Review window row ("Extension replaced"). */
  flashWindow: (text: string) => void;
  /**
   * Extends the link by `by`. Resolves `no-limit` when another tab set No
   * limit meanwhile (the window row says so, once the store has it).
   */
  extend: (by: Extension) => Promise<"done" | "refused" | "no-limit">;
  pausing: boolean;
  pauseError: string | null;
  /** The Pause row's last result ("Paused", "Resumed"), said for a moment. */
  pauseStatus: string;
  setPaused: (paused: boolean) => void;
}

/**
 * The Share window's Extend and Pause, for one project's link: each waits
 * for the server and says its result in its row, or why it failed under it.
 * `onNoLimit` takes an Extend's refusal for No limit, which belongs to the
 * window's choices rather than to Extend (it leaves with them).
 */
export function useReviewControls(
  projectId: string,
  onNoLimit: (message: string) => void,
): ReviewControls {
  const [extending, setExtending] = useState<Extension | null>(null);
  const [extendError, setExtendError] = useState<string | null>(null);
  const [windowStatus, flashWindow, clearWindow] = useFlashStatus();
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const [pauseStatus, flashPause, clearPause] = useFlashStatus();

  const extend = async (by: Extension) => {
    if (extending) return "refused";
    setExtending(by);
    setExtendError(null);
    clearWindow();
    const result = await extendReview(projectId, by);
    setExtending(null);
    if (result.ok) {
      const { reviewEndsAt, commentsPausedAt } = result.value;
      if (reviewEndsAt !== null)
        flashWindow(extendedStatus(reviewEndsAt, commentsPausedAt !== null));
      return "done";
    }
    if ("noLimit" in result) {
      onNoLimit(result.error);
      return "no-limit";
    }
    setExtendError(result.error);
    return "refused";
  };

  const setPaused = (paused: boolean) => {
    if (pausing) return;
    setPausing(true);
    setPauseError(null);
    clearPause();
    void setCommentsPaused(projectId, paused).then((result) => {
      setPausing(false);
      if (result.ok) flashPause(paused ? "Paused" : "Resumed");
      else setPauseError(result.error);
    });
  };

  return {
    extending,
    extendError,
    windowStatus,
    flashWindow,
    extend,
    pausing,
    pauseError,
    pauseStatus,
    setPaused,
  };
}
