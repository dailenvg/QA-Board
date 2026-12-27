"use client";

import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { useId, type ReactNode } from "react";
import { fadeOnly, instant, press } from "@/lib/motion";
import { Icon } from "./Icon";

/** The tick with reduced motion: on and off at once. */
const TICK_INSTANT: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: instant },
  exit: { opacity: 0, transition: instant },
};

interface CheckRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** What the box is for: its name, and nothing else (U27). */
  label: string;
  /** Before the name, decorative (a type icon). */
  leading?: ReactNode;
  /** Right of the name ("New link"): read as the box's description. */
  aside?: ReactNode;
  /** Under the name (flag chips, a note): read as the box's description too. */
  details?: ReactNode;
  /** Busy (a Create or Add on its way): it stays focusable and says so, but doesn't change. */
  inactive?: boolean;
  /** Where the dialog's focus starts. */
  autoFocus?: boolean;
  testId?: string;
}

/**
 * A row to tick (U38): a native checkbox inside a label as wide as the row, so the whole row is
 * the target, and Space, a click on the label and screen readers work with no ARIA. Not a
 * `Switch`: a switch applies at once, a tick applies on the dialog's Create or Add. Named by its
 * label only; what's beside and under it describes it.
 */
export function CheckRow({
  checked,
  onChange,
  label,
  leading,
  aside,
  details,
  inactive = false,
  autoFocus = false,
  testId,
}: CheckRowProps) {
  const reduce = useReducedMotion();
  const nameId = useId();
  const asideId = useId();
  const detailsId = useId();
  const describedBy = [aside ? asideId : null, details ? detailsId : null].filter(Boolean);
  return (
    <motion.label
      {...(reduce || inactive ? {} : { whileTap: press.whileTap, transition: press.transition })}
      data-testid={testId}
      data-checked={checked || undefined}
      // py-3: a one-line row is 44px with its name centred (py-2 put it 8px from the top and
      // 16px from the bottom), and longer rows keep the same 12px above and below.
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-row bg-tile px-3 py-3 transition-colors hover:bg-seg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-panel has-[[aria-disabled=true]]:cursor-not-allowed has-[[aria-disabled=true]]:opacity-50 forced-colors:border forced-colors:border-[CanvasText] forced-colors:has-[:focus-visible]:outline-2 forced-colors:has-[:focus-visible]:outline-offset-2 forced-colors:has-[:focus-visible]:outline-[Highlight] ${
        inactive ? "" : "active:press-tint"
      }`}
    >
      <span className="relative mt-0.5 grid size-5 shrink-0 place-items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            if (!inactive) onChange(event.currentTarget.checked);
          }}
          aria-labelledby={nameId}
          aria-describedby={describedBy.join(" ") || undefined}
          aria-disabled={inactive || undefined}
          data-autofocus={autoFocus || undefined}
          // Forced colors drop the cobalt fill, so ticked and unticked would differ by the tick's
          // thin stroke alone: there a ticked box fills with Highlight and the tick turns
          // HighlightText (the system's own checked look), edged in CanvasText when not.
          className="peer size-5 appearance-none rounded-kbd border-2 border-ink-2 bg-card transition-colors checked:border-brand-text checked:bg-brand-text focus-visible:outline-none forced-colors:border-[CanvasText] forced-colors:bg-[Canvas] forced-colors:forced-color-adjust-none forced-colors:checked:border-[Highlight] forced-colors:checked:bg-[Highlight]"
        />
        <AnimatePresence initial={false}>
          {checked ? (
            <motion.span
              key="tick"
              variants={reduce ? TICK_INSTANT : fadeOnly}
              initial="hidden"
              animate="visible"
              exit="exit"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid place-items-center text-card forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none"
            >
              <Icon name="check" className="size-3.5" />
            </motion.span>
          ) : null}
        </AnimatePresence>
      </span>
      {leading ? (
        <span aria-hidden="true" className="mt-0.5 shrink-0 text-ink-2">
          {leading}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-start justify-between gap-3">
          <span id={nameId} title={label} className="min-w-0 truncate text-body font-medium">
            {label}
          </span>
          {aside ? (
            <span id={asideId} className="shrink-0 text-meta text-muted">
              {aside}
            </span>
          ) : null}
        </span>
        {details ? (
          <span id={detailsId} className="flex min-w-0 flex-wrap gap-2">
            {details}
          </span>
        ) : null}
      </span>
    </motion.label>
  );
}
