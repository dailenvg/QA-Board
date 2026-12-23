import { useLayoutEffect, useRef } from "react";
import { inView, isDrawn, type LivePin } from "./live-pins";

interface LivePinFocusOptions {
  /** The pins, where the overlay last reported them. */
  live: readonly LivePin[];
  /** No marker shows: Hide pins is on, or the frame is resizing. */
  markersHidden: boolean;
  /** The pin whose popover is on the stage, or null. */
  shownId: string | null;
  popoverId: string;
  /** Focus on a pin's marker in the page (`focusPin`): false when the frame can't take it. */
  focusPin: (id: string) => boolean;
  /** Focus on the StageBar, for focus with nowhere else to go. */
  focusBar: () => void;
}

/**
 * Keeps keyboard focus off the page's body around the live pins (WCAG 2.4.3). `toMarker` puts
 * focus on a pin's marker, or the StageBar when no marker shows for it: an edge pill's pin, which
 * the pill is scrolling into view. When the popover closes itself (its pin scrolled out of view
 * or went, or Hide pins) with focus inside it, focus goes to the marker only if it's in view,
 * never to one past the frame's edge (WCAG 2.4.11), and to the StageBar otherwise.
 */
export function useLivePinFocus({
  live,
  markersHidden,
  shownId,
  popoverId,
  focusPin,
  focusBar,
}: LivePinFocusOptions) {
  const toMarker = (id: string, onlyInView = false) => {
    const pin = live.find((each) => each.comment.id === id);
    const shows = !markersHidden && pin && isDrawn(pin.state) && (!onlyInView || inView(pin));
    if (!shows || !focusPin(id)) focusBar();
  };

  // A layout effect: the closing popover is still in the document, leaving (AnimatePresence).
  const lastShown = useRef(shownId);
  useLayoutEffect(() => {
    const closed = lastShown.current;
    lastShown.current = shownId;
    if (closed === null || shownId !== null) return;
    if (document.getElementById(popoverId)?.contains(document.activeElement)) {
      toMarker(closed, true);
    }
  });

  return (id: string) => toMarker(id);
}
