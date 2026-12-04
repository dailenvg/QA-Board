"use client";

import { AnimatePresence, motion } from "motion/react";
import { fadeOnly, usePopVariants } from "@/lib/motion";
import type { Person } from "@/lib/workspace/types";
import { PersonAvatar } from "../ui/PersonAvatar";
import { ASSIGN_COPY } from "./assign-copy";

interface AssigneeChipProps {
  /** Referenced by the card's or popover's description, so it's read with the comment. */
  id?: string;
  /** Who it's assigned to, as the workspace's people name them; null for nobody: no chip. */
  assignee: Pick<Person, "key" | "name" | "avatarSrc" | "you"> | null;
  className?: string;
}

/** "Assigned to you", or "Assigned to Dana Smith"; null for a member without a name. */
export function assigneeLine(assignee: AssigneeChipProps["assignee"]): string | null {
  if (!assignee) return null;
  if (assignee.you) return ASSIGN_COPY.chipYou;
  return assignee.name ? ASSIGN_COPY.chip(assignee.name) : null;
}

/**
 * Who a comment is assigned to (U17, W8): the page chip's shape, the assignee's 20px avatar
 * first, then "Assigned to {Name}", or "Assigned to you" in cobalt, the colour that means a person
 * (U3), with the words saying it too. Display only: the card or popover it's in reads it as part
 * of its description. Assigned or unassigned from More, it pops in or out (a fade with reduced
 * motion); reassigned, the name swaps in place.
 */
export function AssigneeChip({ id, assignee, className = "" }: AssigneeChipProps) {
  const variants = usePopVariants();
  const line = assigneeLine(assignee);
  const tone = assignee?.you ? "bg-brand-soft text-brand-text" : "bg-seg text-ink-2";
  return (
    <AnimatePresence initial={false}>
      {assignee && line ? (
        <motion.p
          key="assignee-chip"
          id={id}
          data-testid="comment-assignee"
          data-you={assignee.you || undefined}
          variants={variants}
          initial="hidden"
          animate="visible"
          exit="exit"
          // `relative overflow-hidden`: the name leaving on a reassign (popLayout) is placed
          // against the chip and clipped to its pill, never spilling past a shorter new name.
          className={`relative inline-flex max-w-full items-center gap-2 overflow-hidden rounded-pill py-0.5 pr-3 pl-0.5 text-label font-semibold transition-colors ${tone} ${className}`}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={assignee.key}
              variants={fadeOnly}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex min-w-0 items-center gap-2"
            >
              <PersonAvatar src={assignee.avatarSrc} size="2xs" />
              <span className="min-w-0 truncate">{line}</span>
            </motion.span>
          </AnimatePresence>
        </motion.p>
      ) : null}
    </AnimatePresence>
  );
}
