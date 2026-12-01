"use client";

import { motion } from "motion/react";
import type { KeyboardEvent } from "react";
import { useRevealVariants } from "@/lib/motion";
import { Button } from "../ui/Button";
import { PIN_MOVE_COPY as COPY } from "./pin-move-copy";

interface PinMoveBarProps {
  /** The pin's number as shown ("4", "T2"). */
  number: string;
  /** The pin has somewhere new to go: until then, Save is unavailable. */
  moved: boolean;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * Move mode's Cancel and Save (U13), floating at the bottom centre of the stage, above the
 * zoom control on phones: phones have no Enter or Escape. Save stays focusable while there's
 * nothing to save (`aria-disabled`), so its state is read out. Escape here cancels too.
 */
export function PinMoveBar({ number, moved, onSave, onCancel }: PinMoveBarProps) {
  const variants = useRevealVariants();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.nativeEvent.stopImmediatePropagation();
    onCancel();
  };
  return (
    <motion.div
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-30 flex justify-center px-3 max-sm:bottom-[calc(env(safe-area-inset-bottom)+4.5rem)]"
    >
      <div
        role="group"
        aria-label={COPY.bar(number)}
        data-testid="pin-move-bar"
        onKeyDown={onKeyDown}
        className="pointer-events-auto flex items-center gap-1 rounded-pill bg-card p-1 shadow-pop"
      >
        <span aria-hidden="true" className="px-3 text-label font-semibold">
          {COPY.bar(number)}
        </span>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {COPY.cancel}
        </Button>
        <Button
          variant="primary"
          size="sm"
          aria-disabled={!moved}
          onClick={() => {
            if (moved) onSave();
          }}
        >
          {COPY.save}
        </Button>
      </div>
    </motion.div>
  );
}
