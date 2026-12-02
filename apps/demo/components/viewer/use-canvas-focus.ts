import { useEffect, useRef, useState, type RefObject } from "react";
import type { ViewerMode } from "./types";

interface CanvasFocusOptions {
  mode: ViewerMode;
  /** Whether the opening mode is known yet (`modeDecided`). */
  modeDecided: boolean;
  /** Whether the viewer reopened a saved draft, which is the one opening that takes focus. */
  hasDraft: boolean;
  overlayRef: RefObject<HTMLDivElement | null>;
  /** Bumped whenever an image surface finishes loading, so a focus that waited can land. */
  stageVersion: number;
}

/**
 * Where focus goes on the stage: entering Comment mode (toolbar or C) puts it on the canvas, so
 * the arrow keys and Enter place a pin right away. A snapshot may still be loading, so the
 * focus waits for it. The mode the viewer opens in leaves focus where the page puts it (a
 * remembered Comment, a site that refuses framing), unless it reopened a draft; one picked
 * meanwhile is `chooseMode`'s to ask for, through `pendCanvasFocus`. Both effects are declared
 * here, in this order, ahead of the viewer's scroll effect.
 */
export function useCanvasFocus({
  mode,
  modeDecided,
  hasDraft,
  overlayRef,
  stageVersion,
}: CanvasFocusOptions) {
  const pending = useRef(false);
  const [openedOnDraft] = useState(hasDraft);
  /** The mode this effect last acted on; null until the opening mode is known. */
  const focusedFor = useRef<ViewerMode | null>(null);
  useEffect(() => {
    if (!modeDecided) return;
    const previous = focusedFor.current;
    focusedFor.current = mode;
    // Unchanged (an effect run twice in development) or the opening mode: nothing to do.
    if (previous === mode || (previous === null && !openedOnDraft)) return;
    pending.current = mode === "comment";
  }, [mode, modeDecided, openedOnDraft]);
  useEffect(() => {
    if (!pending.current || !overlayRef.current) return;
    pending.current = false;
    overlayRef.current.focus({ preventScroll: true });
  }, [mode, stageVersion, overlayRef]);

  /** Asks for the canvas to take focus once it can (true), or withdraws the ask (false). */
  const pendCanvasFocus = (on: boolean) => {
    pending.current = on;
  };

  /** The comments panel's heading, focusable from script: where focus goes when nothing nearer is left. */
  const focusPanelHeading = () => {
    const heading = document.querySelector<HTMLElement>('[data-testid="comments-panel"] h2');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  };

  /**
   * After the composer or a pin's popover closes, keyboard users carry on from the canvas instead
   * of the page top. Browse mode has no comment layer to take focus, so the panel's heading does.
   */
  const returnFocusToCanvas = () => {
    if (overlayRef.current) overlayRef.current.focus({ preventScroll: true });
    else focusPanelHeading();
  };

  return { pendCanvasFocus, focusPanelHeading, returnFocusToCanvas };
}
