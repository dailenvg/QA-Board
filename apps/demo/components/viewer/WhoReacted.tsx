"use client";

import { motion, useReducedMotion } from "motion/react";
import type { RefCallback } from "react";
import { instant, press, spring } from "@/lib/motion";
import { Icon } from "../ui/Icon";
import { WHO_REACTED } from "./reaction-copy";

interface WhoReactedProps {
  expanded: boolean;
  /** The list's id, while it's on the page (`WhoReactedList`). */
  listId: string;
  onToggle: () => void;
  /**
   * The toolbar's roving props (`useRovingToolbar`) when the bar has one. Without them (a
   * read-only bar) it's a plain button: the bar's one Tab stop.
   */
  item?: {
    ref: RefCallback<HTMLElement>;
    tabIndex: number;
    onFocus: () => void;
    "data-roving-key": string;
  };
}

/**
 * Who reacted (W21, U14): the disclosure button at the end of a pin popover's reaction bar, where
 * touch and keyboard users read the names that cards leave to `title`. A 44px target around a 32px
 * pill; its name is the same open or shut, `aria-expanded` says which.
 */
export function WhoReacted({ expanded, listId, onToggle, item }: WhoReactedProps) {
  const reduce = useReducedMotion();
  return (
    <motion.button
      {...item}
      type="button"
      aria-expanded={expanded}
      aria-controls={expanded ? listId : undefined}
      data-testid="who-reacted"
      onClick={onToggle}
      {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
      className="group grid min-h-11 min-w-11 place-items-center focus-visible:outline-none"
    >
      <span className="inline-flex h-8 items-center gap-1 rounded-pill px-3 text-label font-semibold text-ink-2 transition-colors group-hover:bg-hover group-hover:text-ink group-active:bg-press group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus group-aria-expanded:text-ink">
        {WHO_REACTED}
        <motion.span
          aria-hidden="true"
          animate={{ rotate: expanded ? 180 : 0 }}
          transition={reduce ? instant : spring.snappy}
          className="flex"
        >
          <Icon name="chevronDown" className="size-3.5" />
        </motion.span>
      </span>
    </motion.button>
  );
}
