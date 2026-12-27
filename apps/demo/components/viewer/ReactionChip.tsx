"use client";

import { motion, useIsPresent, useReducedMotion } from "motion/react";
import type { RefCallback } from "react";
import { press, usePopVariants } from "@/lib/motion";
import type { ReactionId, ReactionSummary } from "@/lib/reactions/reaction-set";
import { SquiggySticker } from "../brand/mascot/SquiggySticker";
import { chipName, chipTitle, countText, type ReactionMarker } from "./reaction-copy";

interface ReactionChipProps {
  reaction: ReactionId;
  summary: ReactionSummary;
  marker: ReactionMarker;
  /** The toolbar's roving props for this chip (`useRovingToolbar`). */
  item: {
    ref: RefCallback<HTMLElement>;
    tabIndex: number;
    onFocus: () => void;
    "data-roving-key": string;
  };
  /** Takes the viewer's reaction back, or adds it. */
  onToggle: () => void;
}

/**
 * One reaction with its count (U2, U3, U5): a 44px toggle around a 32px pill. The viewer's own
 * is a soft brand fill with a ring, never colour alone; it pops in and out, and the count swaps
 * at once. Named by W3 (up to five names), titled by W4.
 */
export function ReactionChip({ reaction, summary, marker, item, onToggle }: ReactionChipProps) {
  const reduce = useReducedMotion();
  const variants = usePopVariants();
  // While it fades out it takes no taps, so a quick second tap can't land on the leaving chip.
  const present = useIsPresent();
  const { mine } = summary;
  return (
    <motion.button
      {...item}
      type="button"
      layout={reduce ? false : "position"}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      aria-pressed={mine}
      aria-label={chipName(reaction, summary, marker)}
      title={chipTitle(reaction, summary, marker)}
      data-testid="reaction-chip"
      data-reaction={reaction}
      onClick={onToggle}
      {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
      className={`group grid min-h-11 min-w-11 place-items-center focus-visible:outline-none ${
        present ? "" : "pointer-events-none"
      }`}
    >
      <span
        className={`inline-flex h-8 items-center gap-1 rounded-pill px-2 transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus ${
          mine
            ? "bg-brand-soft text-brand-text ring-1 ring-brand-text ring-inset group-hover:ring-2 group-active:ring-2"
            : "bg-seg text-ink-2 group-hover:bg-line-strong group-active:bg-line-strong"
        }`}
      >
        <SquiggySticker reaction={reaction} size={20} />
        <span className="text-label font-semibold tabular-nums">{countText(summary.count)}</span>
      </span>
    </motion.button>
  );
}
