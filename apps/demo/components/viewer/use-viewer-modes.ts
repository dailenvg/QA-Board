import { useState } from "react";
import type { Breakpoint } from "@/lib/store/breakpoints";
import type { FrameCheck } from "@/lib/frame-check/use-frame-check";
import { rememberMode } from "./mode-memory";
import type { ViewerMode } from "./types";
import type { useViewerSurface } from "./use-viewer-surface";

interface ViewerModesOptions {
  view: ReturnType<typeof useViewerSurface>;
  frame: FrameCheck;
  /** Where the mode last picked is remembered in this browser: the project, or a shared link. */
  modeScope: string;
  setOpenId: (id: string | null) => void;
  pendCanvasFocus: (on: boolean) => void;
}

/**
 * Changing the mode or the breakpoint, and how an opening mode is told to screen readers. Both
 * swap the stage, so both close an open popover.
 */
export function useViewerModes({
  view,
  frame,
  modeScope,
  setOpenId,
  pendCanvasFocus,
}: ViewerModesOptions) {
  const { mode } = view;
  // Screen readers heard the frame check start ("Checking whether…"), so they hear how it ended
  // when it put the viewer in Comment mode: the toggle changed on its own and focus stays put.
  // Decided at that moment only, so a mode picked during the wait (or later) says nothing.
  const [wasDecided, setWasDecided] = useState(view.modeDecided);
  const [openedOnSnapshot, setOpenedOnSnapshot] = useState(false);
  if (!wasDecided && view.modeDecided) {
    setWasDecided(true);
    setOpenedOnSnapshot(
      mode === "comment" &&
        frame.state.status === "done" &&
        frame.state.result.verdict === "blocked",
    );
  }

  /** Mode and breakpoint changes swap the stage, so they close an open popover. */
  const setMode = (next: ViewerMode) => {
    setOpenId(null);
    view.setMode(next);
  };
  /**
   * A mode picked by the person (toolbar, C, Escape, Browse buttons), remembered for next
   * time; a mode the viewer opened in or was put in isn't. Entering Comment focuses the
   * canvas, even when picked before the opening mode was known.
   */
  const chooseMode = (next: ViewerMode) => {
    if (next !== mode) pendCanvasFocus(next === "comment");
    setMode(next);
    rememberMode(modeScope, next);
  };
  const setBreakpoint = (next: Breakpoint) => {
    setOpenId(null);
    view.setBreakpoint(next);
  };

  return { openedOnSnapshot, setMode, chooseMode, setBreakpoint };
}
