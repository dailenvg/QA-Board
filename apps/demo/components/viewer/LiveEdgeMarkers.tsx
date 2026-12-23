"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { press, usePopVariants } from "@/lib/motion";
import { Icon } from "../ui/Icon";
import { LIVE_PIN_COPY } from "./live-pin-copy";
import type { EdgeMarker, EdgeMarkers } from "./live-pins";

interface LiveEdgeMarkersProps {
  markers: EdgeMarkers;
  /** Scrolls the site to a pin (`reveal`). */
  onReveal: (id: string) => void;
}

/**
 * Pins scrolled out of the live site's view (U7): one pill per edge, at the
 * top or bottom on the right, with how many are past it. A 32 px pill in a
 * 44 px target; pressing it scrolls the site to the nearest of them, which
 * then shows as a pin.
 */
export function LiveEdgeMarkers({ markers, onReveal }: LiveEdgeMarkersProps) {
  return (
    <AnimatePresence>
      {markers.above ? (
        <EdgePill key="above" edge="above" marker={markers.above} onReveal={onReveal} />
      ) : null}
      {markers.below ? (
        <EdgePill key="below" edge="below" marker={markers.below} onReveal={onReveal} />
      ) : null}
    </AnimatePresence>
  );
}

interface EdgePillProps {
  edge: "above" | "below";
  marker: EdgeMarker;
  onReveal: (id: string) => void;
}

function EdgePill({ edge, marker, onReveal }: EdgePillProps) {
  const reduce = useReducedMotion();
  const variants = usePopVariants();
  return (
    <motion.button
      type="button"
      aria-label={LIVE_PIN_COPY.edge(marker.count, edge)}
      title={LIVE_PIN_COPY.edge(marker.count, edge)}
      data-testid={`live-edge-${edge}`}
      data-count={marker.count}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      whileHover={reduce ? undefined : press.whileHover}
      whileTap={reduce ? undefined : press.whileTap}
      transition={press.transition}
      onClick={() => onReveal(marker.nearestId)}
      // 16 px in from the frame's right edge, so the 44 px target stays off the site's own
      // scrollbar (a classic one is up to 17 px wide).
      className={`group/edge pointer-events-auto absolute right-4 z-30 flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-none ${
        edge === "above" ? "top-1" : "bottom-1"
      }`}
    >
      {/*
        Over any page, light or dark, in either theme: the pins' own fixed band and white halo
        (WCAG 1.4.11), not the themed `inv`, which turns light in dark mode and vanished on a
        white site. Focus is the pins' too: a cobalt ring inside a widened white halo.
      */}
      <span className="flex h-8 items-center gap-1 rounded-pill bg-pin-band px-3 text-label font-bold text-pin-halo shadow-pop ring-2 ring-pin-halo transition-opacity group-hover/edge:opacity-90 group-focus-visible/edge:outline-2 group-focus-visible/edge:outline-offset-2 group-focus-visible/edge:outline-pin-focus group-focus-visible/edge:ring-6 group-active/edge:opacity-90">
        <Icon name={edge === "above" ? "arrowUp" : "arrowDown"} className="size-3.5" />
        {marker.count}
      </span>
    </motion.button>
  );
}
