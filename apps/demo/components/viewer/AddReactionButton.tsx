"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type RefCallback } from "react";
import { press } from "@/lib/motion";
import type { ReactionId, Reactions } from "@/lib/reactions/reaction-set";
import { SquiggyAddIcon } from "../brand/mascot/SquiggyAddIcon";
import { ADD_REACTION } from "./reaction-copy";
import { ReactionPicker } from "./ReactionPicker";

interface AddReactionButtonProps {
  /** The toolbar's roving props for this item (`useRovingToolbar`). */
  item: {
    ref: RefCallback<HTMLElement>;
    tabIndex: number;
    onFocus: () => void;
    "data-roving-key": string;
  };
  /** W7: the picker's name. */
  pickerLabel: string;
  reactions: Reactions | undefined;
  onPick: (reaction: ReactionId, on: boolean) => void;
}

/**
 * Add reaction (U7): the bar's last item, always shown, a 32px ghost circle in a 44px target.
 * It opens the picker; a pick or Escape hands focus back here, a click elsewhere or Tab just
 * closes it.
 */
export function AddReactionButton({
  item,
  pickerLabel,
  reactions,
  onPick,
}: AddReactionButtonProps) {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const pickerId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };

  const setButton = (node: HTMLButtonElement | null) => {
    button.current = node;
    return item.ref(node);
  };

  return (
    <div ref={root} className="relative">
      <motion.button
        ref={setButton}
        type="button"
        tabIndex={item.tabIndex}
        onFocus={item.onFocus}
        data-roving-key={item["data-roving-key"]}
        aria-label={ADD_REACTION}
        title={ADD_REACTION}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? pickerId : undefined}
        data-testid="add-reaction"
        onClick={() => setOpen((value) => !value)}
        {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
        className="group grid size-11 place-items-center focus-visible:outline-none"
      >
        <span className="grid size-8 place-items-center rounded-pill text-muted transition-colors group-hover:bg-hover group-hover:text-ink group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus group-active:bg-seg group-aria-expanded:bg-hover group-aria-expanded:text-ink">
          <SquiggyAddIcon size={16} />
        </span>
      </motion.button>
      <AnimatePresence>
        {open ? (
          <ReactionPicker
            id={pickerId}
            anchorRef={root}
            label={pickerLabel}
            reactions={reactions}
            onPick={(reaction, on) => {
              close(true);
              onPick(reaction, on);
            }}
            onClose={close}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
