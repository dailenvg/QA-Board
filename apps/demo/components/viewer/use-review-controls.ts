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
  /** The Client sign-off row's last result (a Reopen), said for a moment. */
  signOffStatus: string;
  /** Says a result in the Client sign-off row. */
  flashSignOff: (text: string) => void;
}

/**
 * The Share window's Extend and Pause, for one project's link: each waits
 * for the server and says its result in its row, or why it failed under it.
 * The Client sign-off row's status lives here too, for a Reopen to say.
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
  const [signOffStatus, flashSignOff] = useFlashStatus();

  const extend = async (by: Extension) => {
    if (extending) return "refused";
    setExtending(by);
    setExtendError(null);
    clearWindow();
    const result = await extendReview(projectId, by);
    setExtending(null);
    if (result.ok) {
      const { reviewEndsAt, commentsPausedAt, signOff } = result.value;
      if (reviewEndsAt !== null) {
        // A server from before sign-offs (mid-deploy) sends none.
        flashWindow(extendedStatus(reviewEndsAt, commentsPausedAt !== null, Boolean(signOff)));
      }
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
    signOffStatus,
    flashSignOff,
  };
}
