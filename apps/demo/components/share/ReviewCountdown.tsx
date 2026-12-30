"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { fadeOnly } from "@/lib/motion";
import { shortTimeLeft, spokenTimeLeft, type TimeLeft } from "@/lib/share/review-window";
import { Icon } from "../ui/Icon";
import { BADGE_SHELL } from "../ui/StatusChip";
import { useTopBarNote } from "../viewer/top-bar-items";
import { finishedAnnouncement, type FinishedBy } from "./finished-copy";

interface ReviewCountdownProps {
  /** Null once the review window has closed, and on a link without a deadline. */
  left: TimeLeft | null;
  /** The review window has closed (by this clock or the server's word). */
  closed: boolean;
  /** The team has paused comments: that's said instead of the time left. */
  paused: boolean;
  /** A guest finished the review: that's said instead of everything else. */
  finished: FinishedBy | null;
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
  reopened: "The review is open again. You can comment.",
} as const;

const CHIP = { paused: "Comments paused", finished: "Review finished", closed: "Review closed" };

type CountdownState = keyof typeof CHIP | "open";

const ICON = { open: "clock", closed: "clock", paused: "pause", finished: "finish" } as const;

interface ChipContentProps {
  shown: CountdownState;
  left: TimeLeft | null;
  iconClassName: string;
}

/** What the chip says, in the bar and in its "..." menu. */
function ChipContent({ shown, left, iconClassName }: ChipContentProps) {
  return (
    <>
      <Icon name={ICON[shown]} className={iconClassName} />
      {shown !== "open" ? (
        CHIP[shown]
      ) : left ? (
        <>
          <span aria-hidden="true">{shortTimeLeft(left)} left</span>
          <span className="sr-only">{spokenTimeLeft(left)} left to comment</span>
        </>
      ) : null}
    </>
  );
}

/**
 * How long the shared link still takes comments, as a chip in the top bar,
 * refreshed every minute; while comments are paused, a "Comments paused"
 * chip instead, and once a guest has finished the review, "Review finished".
 * Screen readers get the full wording on the chip, and only changes are
 * announced (closing, pausing, resuming, finishing, reopening), not every
 * tick. A link without a deadline shows a chip only while paused or finished.
 * On a phone held sideways the chip is in the bar's "..." menu; changes are
 * announced all the same.
 */
export function ReviewCountdown({ left, closed, paused, finished }: ReviewCountdownProps) {
  // Resuming and reopening are said once, when they happen: never on arrival.
  const [was, setWas] = useState({ paused, finished: finished !== null });
  const [back, setBack] = useState<"resumed" | "reopened" | null>(null);
  if (was.paused !== paused || was.finished !== (finished !== null)) {
    setWas({ paused, finished: finished !== null });
    setBack(was.finished && !finished ? "reopened" : was.paused && !paused ? "resumed" : null);
  }
  const shown = finished
    ? "finished"
    : paused
      ? "paused"
      : left
        ? "open"
        : closed
          ? "closed"
          : null;
  const tone = shown !== "open" || !left ? TONE.closed : left.days === 0 ? TONE.lastDay : TONE.open;
  const announcement = finished
    ? finishedAnnouncement(finished)
    : paused
      ? ANNOUNCEMENT.paused
      : closed
        ? ANNOUNCEMENT.closed
        : back
          ? ANNOUNCEMENT[back]
          : "";
  useTopBarNote(
    "countdown",
    shown ? (
      // A badge beside the status's, so it doesn't pass for one of the menu's buttons.
      <span
        className={`${BADGE_SHELL} shrink-0 font-semibold tabular-nums ${tone}`}
        data-testid="top-bar-countdown"
      >
        <ChipContent shown={shown} left={left} iconClassName="size-4 shrink-0" />
      </span>
    ) : null,
  );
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
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill px-4 text-body font-semibold whitespace-nowrap tabular-nums transition-colors duration-150 sideways-phone:hidden ${tone}`}
          >
            <ChipContent shown={shown} left={left} iconClassName="size-5" />
          </motion.span>
        ) : null}
      </AnimatePresence>
      <p role="status" className="sr-only" data-testid="review-countdown-status">
        {announcement}
      </p>
    </>
  );
}
