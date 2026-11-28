import type { Extension, ReviewWindowChoice } from "@/lib/share/review-window";

/**
 * The Share window's review controls for the link, as its Settings step
 * shows them: the window (and a choice waiting on the extension question),
 * Extend and Pause, each with its saving, result and error.
 */
export interface ShareReview {
  /** The window shown: the link's, or one picked that waits on the extension question. */
  window: ReviewWindowChoice;
  savingWindow: boolean;
  /** Why the last window change, or an Extend refused for No limit, didn't go through. */
  windowError: string | null;
  /** The Review window row's last result, said for a moment. */
  windowStatus: string;
  onWindowChange: (choice: ReviewWindowChoice) => void;
  /** A window picked while the link is extended, until Replace or Keep (D37); null otherwise. */
  pendingWindow: ReviewWindowChoice | null;
  onReplaceExtension: () => void;
  onKeepExtension: () => void;
  extending: Extension | null;
  extendError: string | null;
  /** Resolves `no-limit` when another tab set No limit meanwhile. */
  onExtend: (by: Extension) => Promise<"done" | "refused" | "no-limit">;
  pausing: boolean;
  pauseStatus: string;
  pauseError: string | null;
  onPause: (paused: boolean) => void;
}

/** Where "Go to settings" takes focus: the window's choice, the first Extend button, or Pause. */
export type SettingsFocus = "window" | "extend" | "pause";
