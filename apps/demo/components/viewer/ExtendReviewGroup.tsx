"use client";

import { motion } from "motion/react";
import { useId } from "react";
import { useRevealVariants } from "@/lib/motion";
import { EXTENSION_LABELS, EXTENSIONS, type Extension } from "@/lib/share/review-window";
import { Button } from "../ui/Button";
import { FieldError } from "../ui/FieldError";

interface ExtendReviewGroupProps {
  /** The Extend on its way to the server; null while none is. */
  extending: Extension | null;
  /** Why the last Extend didn't go through; null when it did. */
  error: string | null;
  onExtend: (by: Extension) => void;
  /** The link is on its way out (revoking): nothing can change. */
  disabled: boolean;
}

/**
 * "Extend by" 24 hours, 3 days or 7 days, inside the Review window row:
 * plain buttons, each named by its words. While one is saving it says so,
 * and none can be pressed. Never shown on No limit, which has no end to move:
 * a keyed motion element, it enters and leaves in its parent's AnimatePresence.
 */
export function ExtendReviewGroup({
  extending,
  error,
  onExtend,
  disabled,
}: ExtendReviewGroupProps) {
  const labelId = useId();
  const errorId = useId();
  const variants = useRevealVariants();
  const busy = extending !== null || disabled;
  return (
    <motion.div
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="flex flex-col"
    >
      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={error ? errorId : undefined}
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3"
        data-testid="extend-review"
      >
        <p id={labelId} className="text-meta font-semibold text-ink-2">
          Extend by
        </p>
        {/* One row at 375 (about 256 of 311px); wraps rather than overflowing at 320px, at
            200% text, or while one reads "Extending…" (WCAG 1.4.10). */}
        <div className="flex flex-wrap gap-2">
          {EXTENSIONS.map((by) => (
            <Button
              key={by}
              variant="secondary"
              size="sm"
              aria-disabled={busy || undefined}
              onClick={busy ? undefined : () => onExtend(by)}
              data-extend={by}
              data-testid={`extend-review-${by}`}
            >
              {extending === by ? "Extending…" : EXTENSION_LABELS[by]}
            </Button>
          ))}
        </div>
      </div>
      <FieldError id={errorId} message={error} />
    </motion.div>
  );
}
