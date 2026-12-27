"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { fadeOnly, press, usePopVariants } from "@/lib/motion";
import {
  REACTION_IDS,
  REACTION_LABEL,
  REACTION_MOODS,
  type ReactionId,
  type Reactions,
} from "@/lib/reactions/reaction-set";
import { useMediaQuery } from "@/lib/use-media-query";
import { Squiggy } from "../brand/mascot/Squiggy";
import { SquiggySticker } from "../brand/mascot/SquiggySticker";
import {
  fittingAlign,
  fittingShift,
  fittingSide,
  revealMenu,
  type MenuAlign,
} from "../ui/menu-fit";
import type { MenuPlacement } from "../ui/menu-side";
import { MenuPanel } from "../ui/MenuPanel";
import { pickerKey } from "./picker-keys";

interface ReactionPickerProps {
  id: string;
  /** What the picker opens from (Add), which it's placed against. */
  anchorRef: RefObject<HTMLElement | null>;
  /** W7: "React to comment 3". */
  label: string;
  reactions: Reactions | undefined;
  /** A pick: on unless it's already the viewer's. The caller closes the picker. */
  onPick: (reaction: ReactionId, on: boolean) => void;
  /** `returnFocus`: back to Add (Escape); Tab lets focus move on. */
  onClose: (returnFocus: boolean) => void;
}

const OPTION_SELECTOR = '[role="menuitemcheckbox"]';

/**
 * The six reactions in one row (U8-U11): a menu of checkboxes popping from Add, above it where
 * there's room, in the same DOM as its bar, so a pin's popover keeps its Escape and
 * outside-click rules. Focus starts on the first; a caption names the option hovered or focused,
 * and that option's sticker becomes a live Squiggy wearing its art, in its mood, except on touch and under
 * reduced motion, where the stickers stay as they are.
 */
export function ReactionPicker({
  id,
  anchorRef,
  label,
  reactions,
  onPick,
  onClose,
}: ReactionPickerProps) {
  const variants = usePopVariants();
  const reduce = useReducedMotion();
  const pointerFine = useMediaQuery("(hover: hover) and (pointer: fine)");
  const ref = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<MenuPlacement | null>(null);
  const [align, setAlign] = useState<MenuAlign>("end");
  const [shift, setShift] = useState(0);
  const [hovered, setHovered] = useState<ReactionId | null>(null);
  const [focused, setFocused] = useState<ReactionId | null>(null);
  const shown = hovered ?? focused;
  const live = !reduce && pointerFine ? shown : null;

  // Before paint, so it never shows on the side it's about to leave. One row never scrolls inside
  // itself: fitting neither side (a pin popover's body, scrolled short), it opens below, which the
  // scroller around it can always scroll to; lined up with neither of Add's edges, it slides in.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const fit = fittingSide("above", anchor, ref.current);
    const placed = fittingAlign(anchor, ref.current);
    setSide(fit.maxHeight === null ? fit.side : "below");
    setAlign(placed);
    setShift(fittingShift(anchor, ref.current, placed));
  }, [anchorRef]);

  // Once it's placed: the scroller around it shows it whole, then focus lands without scrolling.
  useEffect(() => {
    if (!side) return;
    revealMenu(anchorRef.current, ref.current, side);
    ref.current?.querySelector<HTMLElement>(OPTION_SELECTOR)?.focus({ preventScroll: true });
  }, [anchorRef, side]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = Array.from(ref.current?.querySelectorAll<HTMLElement>(OPTION_SELECTOR) ?? []);
    const index = options.indexOf(document.activeElement as HTMLElement);
    const action = pickerKey(event.key, index, options.length);
    if (!action) return;
    if (action.kind === "move") {
      event.preventDefault();
      options[action.index]?.focus();
    } else if (action.kind === "pick") {
      // Not left to the button's click, so a held Space can't pick twice.
      event.preventDefault();
      const reaction = REACTION_IDS[index];
      if (reaction) onPick(reaction, !reactions?.[reaction]?.mine);
    } else {
      if (action.returnFocus) {
        event.preventDefault();
        event.stopPropagation();
      }
      onClose(action.returnFocus);
    }
  };

  return (
    <MenuPanel
      ref={ref}
      id={id}
      label={label}
      variants={variants}
      side={side ?? "above"}
      align={align}
      maxHeight={null}
      orientation="horizontal"
      widthClass="w-75"
      shift={shift}
      onKeyDown={onKeyDown}
    >
      <div className="flex gap-1" onPointerLeave={() => setHovered(null)}>
        {REACTION_IDS.map((reaction) => {
          const mine = Boolean(reactions?.[reaction]?.mine);
          return (
            <motion.button
              key={reaction}
              type="button"
              role="menuitemcheckbox"
              aria-checked={mine}
              aria-label={REACTION_LABEL[reaction]}
              tabIndex={-1}
              data-reaction={reaction}
              onClick={() => onPick(reaction, !mine)}
              onPointerEnter={() => setHovered(reaction)}
              onFocus={() => setFocused(reaction)}
              {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
              // Yours keeps its fill on hover and focus and thickens its ring, as a chip does (U3),
              // so "already yours" never flips to the plain hover fill under the pointer.
              className={`grid size-11 shrink-0 place-items-center rounded-row transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                mine
                  ? "bg-brand-soft ring-1 ring-brand-text ring-inset hover:ring-2 focus-visible:ring-2 active:ring-2"
                  : "hover:bg-hover focus-visible:bg-hover active:bg-press"
              }`}
            >
              <span aria-hidden="true" className="relative grid size-8 place-items-center">
                <AnimatePresence initial={false}>
                  {live === reaction ? (
                    <motion.span
                      key="live"
                      variants={fadeOnly}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      data-testid="picker-live-squiggy"
                      className="absolute inset-0 grid place-items-center"
                    >
                      {/* Wearing the sticker it stands in for, die-cut edge and all (U11, C). */}
                      <Squiggy
                        mood={REACTION_MOODS[reaction]}
                        art={reaction}
                        size={32}
                        perked
                        followCursor={false}
                        as="span"
                      />
                    </motion.span>
                  ) : (
                    <motion.span
                      key="sticker"
                      variants={fadeOnly}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="absolute inset-0 grid place-items-center"
                    >
                      <SquiggySticker reaction={reaction} size={32} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </span>
            </motion.button>
          );
        })}
      </div>
      {/* The option's name, not a hint (W8); the options carry their names for screen readers. */}
      <p aria-hidden="true" className="mt-1 min-h-4 truncate px-1 text-label text-ink-2">
        {shown ? REACTION_LABEL[shown] : ""}
      </p>
    </MenuPanel>
  );
}
