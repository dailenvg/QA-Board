"use client";

import { motion, useReducedMotion } from "motion/react";
import { usePopVariants } from "@/lib/motion";
import type { ReactionId, ReactionSummary } from "@/lib/reactions/reaction-set";
import { SquiggySticker } from "../brand/mascot/SquiggySticker";
import { chipName, chipTitle, countText, type ReactionMarker } from "./reaction-copy";

interface ReadOnlyReactionChipProps {
  reaction: ReactionId;
  summary: ReactionSummary;
  marker: ReactionMarker;
  /**
   * A tap or click on it (R13): opens the comment's pin popover, where Who reacted lists the names.
   * Pointer-only on purpose: the bar has no Tab stop here, and a keyboard user opens the pin.
   * Undefined in the popover itself, where the names are already one button away.
   */
  onOpen?: () => void;
}

/**
 * A reaction that can't be changed here (U6, B4): plain text, never a button and never dimmed.
 * Its W3 words are sr-only text, read in place (no aria-label: a span without a role isn't
 * reliably read by one); the face and count beside them are hidden from reading. On a card or
 * reply a tap opens the pin popover's names (`onOpen`), with no change to its look.
 */
export function ReadOnlyReactionChip({
  reaction,
  summary,
  marker,
  onOpen,
}: ReadOnlyReactionChipProps) {
  const reduce = useReducedMotion();
  const variants = usePopVariants();
  return (
    <motion.span
      layout={reduce ? false : "position"}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      title={chipTitle(reaction, summary, marker)}
      data-testid="reaction-chip-read-only"
      data-reaction={reaction}
      onClick={onOpen}
      className="grid min-h-11 min-w-11 place-items-center"
    >
      <span className="sr-only">{chipName(reaction, summary, marker)}</span>
      <span
        aria-hidden="true"
        className={`inline-flex h-8 items-center gap-1 rounded-pill px-2 ${
          summary.mine
            ? "bg-brand-soft text-brand-text ring-1 ring-brand-text ring-inset"
            : "bg-seg text-ink-2"
        }`}
      >
        <SquiggySticker reaction={reaction} size={20} />
        <span className="text-label font-semibold tabular-nums">{countText(summary.count)}</span>
      </span>
    </motion.span>
  );
}
