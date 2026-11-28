"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { fadeOnly } from "@/lib/motion";
import { shortTimeLeft, spokenTimeLeft, type TimeLeft } from "@/lib/share/review-window";
import { Icon } from "../ui/Icon";

interface ReviewCountdownProps {
  /** Null once the review window has closed, and on a link without a deadline. */
  left: TimeLeft | null;
  /** The review window has closed (by this clock or the server's word). */
  closed: boolean;
  /** The team has paused comments: that's said instead of the time left. */
  paused: boolean;
}

/**
 * Open: the brand lime under ink (15.7:1, the same in both themes), so the
 * deadline stands out in the bar. The last day turns to the solid danger fill
 * (7.7:1 light, 6.9:1 dark), and the wording drops to hours. Closed and
 * paused are neutral.
 */
const TONE = {
  open: "bg-highlight text-on-highlight",
  lastDay: "bg-danger text-card",
  closed: "bg-seg text-ink",
} as const;

const ANNOUNCEMENT = {
  closed: "The review window has closed. You can still read every comment.",
  paused: "Comments are paused. You can still read every comment.",
  resumed: "Comments are open. You can comment again.",
} as const;

/**
 * How long the shared link still takes comments, as a chip in the top bar,
 * refreshed every minute; while comments are paused, a "Comments paused"
 * chip instead. Screen readers get the full wording on the chip, and only
 * changes are announced (closing, pausing, resuming), not every tick. A link
 * without a deadline shows a chip only while paused.
 */
export function ReviewCountdown({ left, closed, paused }: ReviewCountdownProps) {
  // Resuming is said once, when it happens: never on arrival.
  const [wasPaused, setWasPaused] = useState(paused);
  const [resumed, setResumed] = useState(false);
  if (wasPaused !== paused) {
    setWasPaused(paused);
    setResumed(!paused);
  }
  const shown = paused ? "paused" : left ? "open" : closed ? "closed" : null;
  const tone = shown !== "open" || !left ? TONE.closed : left.days === 0 ? TONE.lastDay : TONE.open;
  const announcement = paused
    ? ANNOUNCEMENT.paused
    : closed
      ? ANNOUNCEMENT.closed
      : resumed
        ? ANNOUNCEMENT.resumed
        : "";
  return (
    <>
      <AnimatePresence initial={false} mode="popLayout">
        {shown ? (
          <motion.span
            key={shown}
            variants={fadeOnly}
            initial="hidden"
            animate="visible"
            exit="exit"
            data-testid="review-countdown"
            data-state={shown}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill px-4 text-body font-semibold whitespace-nowrap tabular-nums transition-colors duration-150 ${tone}`}
          >
            <Icon name={shown === "paused" ? "pause" : "clock"} className="size-5" />
            {shown === "open" && left ? (
              <>
                <span aria-hidden="true">{shortTimeLeft(left)} left</span>
                <span className="sr-only">{spokenTimeLeft(left)} left to comment</span>
              </>
            ) : shown === "paused" ? (
              "Comments paused"
            ) : (
              "Review closed"
            )}
          </motion.span>
        ) : null}
      </AnimatePresence>
      <p role="status" className="sr-only" data-testid="review-countdown-status">
        {announcement}
      </p>
    </>
  );
}
