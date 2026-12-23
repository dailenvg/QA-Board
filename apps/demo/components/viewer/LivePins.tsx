"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { normaliseRoute, sameRoute } from "@/lib/live/comment-live";
import type { PinNumber } from "@/lib/store/pin-numbers";
import type { Comment } from "@/lib/store/types";
import { LiveEdgeMarkers } from "./LiveEdgeMarkers";
import { useLiveFit } from "./live-fit";
import { markerLook } from "./live-markers";
import { LIVE_PIN_COPY } from "./live-pin-copy";
import {
  clampToStage,
  edgeMarkers,
  inView,
  isDrawn,
  liveKey,
  mergeReports,
  type EdgeMarkers,
} from "./live-pins";
import type { Draft, PinPoint } from "./types";
import { useLivePinFocus } from "./use-live-pin-focus";
import type { LiveTracking } from "./use-live-tracking";

/** How long a new route holds before "Now on {route}" is said (U28), in ms. */
const ROUTE_SETTLE_MS = 400;

/** No edge pills: Hide pins is on. */
const NO_EDGE_MARKERS: EdgeMarkers = { above: null, below: null };

interface LivePinsProps {
  /** The stage's pins: this page's comments at this breakpoint, shown on the current tab. */
  pins: readonly Comment[];
  numbers: ReadonlyMap<string, PinNumber>;
  tracking: LiveTracking;
  /**
   * The draft on the stage: one placed on this page is tracked with the pins, and no popover
   * opens while it's being written.
   */
  draft: Draft | null;
  /** Hide pins is on (U36): no markers, the site in full view. */
  hidden: boolean;
  /** The live site's page, as the overlay reported it. */
  route: string;
  /** Focus on the StageBar, for focus with nowhere else to go. */
  focusBar: () => void;
  /** The popover's element id, to tell whether focus is inside it. */
  popoverId: string;
  selectedId: string | null;
  openId: string | null;
  /** A marker picked in the page: select its comment and open its popover. */
  onPick: (id: string) => void;
  /** The open popover's pin scrolled out of view, or its element went: it closes. */
  onLeave: () => void;
  /** The open pin's popover, beside `at` (% of the frame, kept on the stage). */
  popover: (at: PinPoint) => ReactNode;
}

/**
 * The live site's pins (M4, D14, D33). Their markers are drawn in the page by the overlay,
 * where its own scroll carries them; this sends it how they look (`markerLook`), which is
 * selected and open, and Hide pins, and fades them while the frame resizes (U12). Over the
 * frame it keeps what the parent owns: the edge markers for pins past the top or bottom, the
 * open pin's popover where the overlay last reported its pin, and which page it is (W39). The
 * popover closes when its pin scrolls out of view or its element goes; a selected pin whose
 * element is gone keeps its popover by its ghost. A draft placed on the page is tracked too, so
 * its pin follows its element (`LiveDraft` draws it).
 */
export function LivePins({
  pins,
  numbers,
  tracking,
  draft,
  hidden,
  route,
  focusBar,
  popoverId,
  selectedId,
  openId,
  onPick,
  onLeave,
  popover,
}: LivePinsProps) {
  const fit = useLiveFit();
  const { track, mark, fit: fitTo, reveal, reports, resizing, focusPin } = tracking;
  const { onPick: hearPicks } = tracking;

  const draftId = draft?.commentId;
  // Only on the page it was placed on: a kept draft from another page has nothing here to follow.
  const draftAnchor = draft?.surfaceKey === liveKey(route) ? draft.live?.anchor : undefined;
  const drafted = useMemo(
    () => (draftId && draftAnchor ? { id: draftId, anchor: draftAnchor } : null),
    [draftId, draftAnchor],
  );
  useEffect(() => {
    track(pins, drafted);
  }, [pins, drafted, track]);
  useEffect(() => () => track([]), [track]);
  useEffect(() => {
    fitTo(fit.scale, fit.viewport);
  }, [fit.scale, fit.viewport, fitTo]);
  useEffect(() => hearPicks(onPick), [hearPicks, onPick]);

  const live = mergeReports(pins, reports, fit.viewport);
  const markers = live.flatMap((pin) => {
    const number = numbers.get(pin.comment.id)?.label;
    return number ? [markerLook(pin.comment, number, pin.state)] : [];
  });
  // Sent only when something in it changed (`mark`).
  useEffect(() => {
    mark({
      type: "markers",
      markers,
      selected: selectedId,
      expanded: openId,
      hidden: hidden || resizing,
    });
  });

  // Said once the route has held for a moment (U28): a page that redirects itself on the client
  // (pushState, then replaceState) is announced once, at the page it lands on, and a quick
  // there-and-back says nothing. Said as pins key it, without tracking parameters (CD).
  const heardRoute = useRef(route);
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    if (sameRoute(heardRoute.current, route)) return;
    const timer = setTimeout(() => {
      heardRoute.current = route;
      setAnnounced(LIVE_PIN_COPY.nowOn(normaliseRoute(route)));
    }, ROUTE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [route]);

  const opened = live.find((pin) => pin.comment.id === openId);
  const ghost = opened?.state === "missing" && opened.comment.id === selectedId;
  const open = opened && ((isDrawn(opened.state) && inView(opened)) || ghost) ? opened : null;
  // Gone from view once reported there: its popover closes, as it would for a click elsewhere.
  const left = opened !== undefined && opened.state !== "pending" && !open;
  useEffect(() => {
    if (left) onLeave();
  }, [left, onLeave]);
  const toMarker = useLivePinFocus({
    live,
    markersHidden: hidden || resizing,
    shownId: open && !hidden ? open.comment.id : null,
    popoverId,
    focusPin,
    focusBar,
  });
  // The pill scrolls its pin into view, and focus follows it to the marker (WCAG 2.4.3).
  const revealPin = (id: string) => {
    reveal(id);
    toMarker(id);
  };

  return (
    <div className="pointer-events-none absolute inset-0" data-testid="live-pins">
      <p role="status" className="sr-only" data-testid="live-route-status">
        {announced}
      </p>
      {/* Always mounted, so Hide pins fades the pills out rather than dropping them. */}
      <LiveEdgeMarkers
        markers={hidden ? NO_EDGE_MARKERS : edgeMarkers(live)}
        onReveal={revealPin}
      />
      <AnimatePresence>
        {open && !hidden && !draft ? popover(clampToStage(open.at)) : null}
      </AnimatePresence>
    </div>
  );
}
