"use client";

import { motion, useReducedMotion } from "motion/react";
import { duration, instant, press, spring } from "@/lib/motion";
import type { CommentPriority } from "@/lib/store/types";
import { commentTone, type CommentTone } from "./comment-tone";
import { PinNumberText } from "./PinNumberText";
import { PriorityDot } from "./PriorityDot";
import { TeamOnlyBadge } from "./TeamOnlyBadge";
import { usePinDrag, type PinDragHandlers } from "./use-pin-drag";

type PinTone = "active" | "resolved" | "draft" | "unsent";

interface PinProps {
  id?: string;
  /** The number shown ("4", or "T1" for a team-only comment, D13); null for a draft. */
  number: string | null;
  x: number;
  y: number;
  tone: PinTone;
  /** Colors an active pin by its commenter (resolved pins are green for everyone). */
  author?: string;
  /** Marks the pin's top-right corner; the pin keeps its commenter's color (U3). */
  priority?: CommentPriority;
  /** Kept to the team (057): a lock on the bottom-right corner (U6). */
  teamOnly?: boolean;
  selected?: boolean;
  /** The comment's popover is open; it's controlled by `popoverId`. */
  expanded?: boolean;
  popoverId?: string;
  label: string;
  onSelect?: () => void;
  /** Dragged with a mouse or pen (D46): the comment's team author's, or the owner's, on a surface. */
  drag?: PinDragHandlers;
  /**
   * Being moved from More (U13): lifted, and the move layer's cursor, so it takes no pointer or
   * keyboard focus of its own; clicks go to the layer under it.
   */
  moving?: boolean;
  /**
   * Another pin is lifted: faded to 40%, and inert, so out of the way of the pointer, the Tab key
   * and a screen reader's virtual cursor, none of which may open it mid-move.
   */
  dimmed?: boolean;
}

const DRAFT_TONES: Record<"draft" | "unsent", CommentTone> = {
  draft: { className: "bg-inv text-on-inv" },
  /** A draft whose post failed: kept, and marked until it goes through. */
  unsent: { className: "bg-danger text-card" },
};

/**
 * Numbered teardrop marker. Its sharp bottom-left corner sits exactly on the
 * point; the 44px button around it keeps the touch target generous. Halo,
 * selection and focus rings come from `.pin-marker` in globals.css so they
 * stay visible over any page or image. Pressing it opens the comment's popover.
 * A movable one drags with a mouse or pen (`usePinDrag`): lifted, it grows to the
 * selected scale above the others, which dim.
 */
export function Pin({
  id,
  number,
  x,
  y,
  tone,
  author = "",
  priority,
  teamOnly = false,
  selected = false,
  expanded = false,
  popoverId,
  label,
  onSelect,
  drag,
  moving = false,
  dimmed = false,
}: PinProps) {
  const reduce = useReducedMotion();
  const { ref, offset, dragged, endsDrag, handlers } = usePinDrag({ x, y }, drag);
  const lifted = dragged || moving;
  const interactive = Boolean(onSelect) && !moving;
  const reachable = interactive && !dimmed;
  const scaled = (selected || lifted) && !reduce;
  const paint =
    tone === "draft" || tone === "unsent"
      ? DRAFT_TONES[tone]
      : commentTone(author, tone === "resolved");
  return (
    <motion.button
      type="button"
      data-pin-id={id}
      data-testid={tone === "draft" || tone === "unsent" ? "draft-pin" : "pin"}
      data-status={tone}
      aria-label={label}
      aria-haspopup={interactive ? "dialog" : undefined}
      aria-expanded={interactive ? expanded : undefined}
      aria-controls={expanded ? popoverId : undefined}
      // The draft pin only marks where the composer points; the composer itself is announced.
      aria-hidden={interactive ? undefined : true}
      tabIndex={reachable ? 0 : -1}
      inert={dimmed}
      data-lifted={lifted || undefined}
      {...handlers}
      ref={ref}
      onClick={(event) => {
        event.stopPropagation();
        if (endsDrag(event) || dimmed) return;
        onSelect?.();
      }}
      // Scales from the tip so a selected pin never drifts off its point. The drag's offset and
      // the glide to a new place (`usePinDrag`) are transforms on top of its place.
      style={{
        left: `${x}%`,
        top: `${y}%`,
        translate: "0 -100%",
        transformOrigin: "0 100%",
        x: offset.x,
        y: offset.y,
      }}
      className={`touch-design absolute flex size-11 items-end justify-start focus-visible:outline-none pointer-coarse:active:brightness-90 ${
        lifted ? "z-30" : selected ? "z-20" : "z-10"
      } ${reachable ? "pointer-events-auto" : "pointer-events-none"} ${
        // One or the other, so the dragged pin's cursor never depends on the CSS's order.
        dragged ? "pointer-fine:cursor-grabbing" : drag ? "pointer-fine:cursor-grab" : ""
      }`}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
      animate={{ opacity: dimmed ? 0.4 : 1, scale: scaled ? 1.15 : 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
      // Dimming is a quick fade (U12), at once under reduced motion.
      transition={{ ...spring.snappy, opacity: reduce ? instant : { duration: duration.micro } }}
      // A selected pin is large already, and a mouse often rests right on a new one's tip: growing
      // there would move its edge off the mouse and back, over and over.
      whileHover={reduce || !reachable || lifted || selected ? undefined : { scale: 1.08 }}
      whileTap={reduce || !reachable || drag ? undefined : press.whileTap}
    >
      <span
        aria-hidden="true"
        data-selected={selected || undefined}
        style={paint.style}
        className={`pin-marker relative grid size-8 place-items-center rounded-pin text-label font-bold transition-shadow ${paint.className}`}
      >
        {number === null ? tone === "unsent" ? "!" : "+" : <PinNumberText number={number} />}
        <PriorityDot priority={priority} on="pin" />
        <TeamOnlyBadge show={teamOnly} />
      </span>
    </motion.button>
  );
}
