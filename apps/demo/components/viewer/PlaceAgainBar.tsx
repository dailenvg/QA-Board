"use client";

import { AnimatePresence, motion } from "motion/react";
import type { KeyboardEvent } from "react";
import { useRevealVariants } from "@/lib/motion";
import { Button } from "../ui/Button";
import { PLACE_AGAIN_COPY as COPY } from "./place-again-copy";

interface PlaceAgainBarProps {
  /** A live pin is being placed again (`usePlaceAgain`). */
  placing: boolean;
  onCancel: () => void;
}

/**
 * While a live pin is placed again (W47b): its placing line, read once as it arrives (a status
 * region that's always there), and shown at the bottom centre of the stage as Move pin's bar
 * is, with Cancel for touch screens, which have no Escape. Escape here cancels too.
 *
 * It sits 8px clear of the live site's lower edge pill (`LiveEdgeMarkers`: 4px inset, 44px
 * target, 16px in from the frame's right), not 16px up as Move pin's does: the pill stays in
 * use while placing, and a phone's stage or a narrow breakpoint's frame put it under the bar.
 * The live site has no zoom control to clear.
 */
export function PlaceAgainBar({ placing, onCancel }: PlaceAgainBarProps) {
  const variants = useRevealVariants();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.nativeEvent.stopImmediatePropagation();
    onCancel();
  };
  return (
    <>
      <p role="status" className="sr-only" data-testid="place-again-status">
        {placing ? COPY.placing : ""}
      </p>
      <AnimatePresence>
        {placing ? (
          <motion.div
            key="place-again-bar"
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+3.5rem)] z-30 flex justify-center px-3"
          >
            <div
              data-testid="place-again-bar"
              onKeyDown={onKeyDown}
              className="pointer-events-auto flex max-w-full items-center gap-1 rounded-pill bg-card p-1 shadow-pop"
            >
              <span aria-hidden="true" className="min-w-0 px-3 text-label font-semibold">
                {COPY.placing}
              </span>
              <Button variant="ghost" size="sm" className="shrink-0" onClick={onCancel}>
                {COPY.cancel}
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
