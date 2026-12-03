"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { instant, spring, usePopVariants } from "@/lib/motion";
import { useIsClient } from "@/lib/use-is-client";
import { HighlightedText } from "../search/HighlightedText";
import { fittingSide } from "../ui/menu-fit";
import { MIN_CAPPED_HEIGHT, type MenuPlacement } from "../ui/menu-side";
import { PersonAvatar } from "../ui/PersonAvatar";
import { MENTION_COPY } from "./mention-copy";
import type { MentionPickerState } from "./use-mention-query";

interface MentionPickerProps {
  picker: MentionPickerState;
  /** The text field's box: the list opens under it, or above it when there's no room below. */
  anchorRef: RefObject<HTMLElement | null>;
  /**
   * A phone's docked composer: the list opens above it, fixed to the screen and capped to the
   * room there, or over its top when that's under about three rows (U20).
   */
  dockRef?: RefObject<HTMLElement | null>;
}

/** Where the list goes: by the field (`side`, capped or not), or fixed above a docked composer. */
type Fit =
  | { kind: "field"; side: MenuPlacement; maxHeight: number | null }
  | { kind: "docked"; style: CSSProperties };

const SIDE_CLASS: Record<MenuPlacement, string> = {
  below: "top-full mt-1",
  above: "bottom-full mb-1",
};

/** The gap between the list and what it opens by, and the room it keeps from the screen's edge. */
const GAP = 4;
const EDGE = 8;
/** As wide as the field, up to this. */
const MAX_WIDTH = 288;

/**
 * Above the docked composer `dock`, lined up with the field `anchor`, as tall as the room up to
 * the top of what's visible (an on-screen keyboard shrinks it). Under `MIN_CAPPED_HEIGHT` there,
 * it covers the composer's top instead, ending above the field.
 */
function dockedFit(dock: HTMLElement, anchor: HTMLElement | null): Fit {
  const box = dock.getBoundingClientRect();
  const field = anchor?.getBoundingClientRect() ?? box;
  const top = (window.visualViewport?.offsetTop ?? 0) + EDGE;
  const room = box.top - GAP - top;
  const bottom = room >= MIN_CAPPED_HEIGHT ? box.top : field.top;
  return {
    kind: "docked",
    style: {
      position: "fixed",
      left: field.left,
      width: Math.min(field.width, MAX_WIDTH),
      bottom: window.innerHeight - bottom + GAP,
      maxHeight: Math.max(MIN_CAPPED_HEIGHT, bottom - GAP - top),
    },
  };
}

/**
 * The mention picker's list (U20): up to six people, avatar and name with the typed part
 * marked, the active one tinted with a glide between rows. Focus stays in the field
 * (`aria-activedescendant`), so the options are never focused, and pressing one keeps it there.
 * With nobody to offer, one muted row says why. It pops in and out.
 */
export function MentionPicker({ picker, anchorRef, dockRef }: MentionPickerProps) {
  const variants = usePopVariants();
  const reduce = useReducedMotion();
  const client = useIsClient();
  const panelRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit>({ kind: "field", side: "below", maxHeight: null });
  const { open, options, empty } = picker;

  useLayoutEffect(() => {
    if (!open) return;
    const dock = dockRef?.current;
    setFit(
      dock
        ? dockedFit(dock, anchorRef.current)
        : { kind: "field", ...fittingSide("below", anchorRef.current, panelRef.current) },
    );
  }, [open, options.length, empty, anchorRef, dockRef]);

  const list = (
    <AnimatePresence>
      {open ? (
        <MentionList
          key="mention-picker"
          ref={panelRef}
          picker={picker}
          fit={fit}
          variants={variants}
          reduce={reduce === true}
        />
      ) : null}
    </AnimatePresence>
  );
  // Fixed to the screen, out of the docked composer, which scrolls and so would clip it.
  return dockRef && client ? createPortal(list, document.body) : list;
}

interface MentionListProps {
  ref: RefObject<HTMLDivElement | null>;
  picker: MentionPickerState;
  fit: Fit;
  variants: ReturnType<typeof usePopVariants>;
  reduce: boolean;
}

/** The open list. While it fades out it takes no pointer events, so a quick tap goes past it. */
function MentionList({ ref, picker, fit, variants, reduce }: MentionListProps) {
  const present = useIsPresent();
  const { listboxId, optionId, options, active, empty, onChoose, onHover } = picker;
  const placed =
    fit.kind === "docked" ? "z-50" : `absolute left-0 z-50 w-full max-w-72 ${SIDE_CLASS[fit.side]}`;
  const capped = fit.kind === "docked" || fit.maxHeight !== null;
  return (
    <motion.div
      ref={ref}
      id={listboxId}
      role="listbox"
      aria-label={MENTION_COPY.listbox}
      data-testid="mention-picker"
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      style={
        fit.kind === "docked"
          ? fit.style
          : {
              maxHeight: fit.maxHeight ?? undefined,
              transformOrigin: `${fit.side === "below" ? "top" : "bottom"} left`,
            }
      }
      className={`${placed} flex flex-col rounded-tile bg-card p-2 shadow-pop ring-1 ring-line ${
        capped ? "overflow-y-auto overscroll-contain" : ""
      } ${present ? "" : "pointer-events-none"}`}
    >
      {options.map(({ person, match }, index) => (
        <div
          key={person.key}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          data-testid="mention-option"
          // Pressing keeps focus in the field, so the caret stays where the name goes.
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={index === active ? undefined : () => onHover(index)}
          onClick={() => onChoose(index)}
          className="relative flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-row px-3"
        >
          {index === active ? (
            <motion.span
              layoutId={`${listboxId}-active`}
              transition={reduce ? instant : spring.snappy}
              aria-hidden="true"
              className="absolute inset-0 rounded-row bg-brand-soft"
            />
          ) : null}
          {/* Positioned already, so it sits over the tint; decorative, the name is beside it. */}
          <PersonAvatar src={person.avatarSrc} size="xs" />
          <span className="relative min-w-0 flex-1 truncate text-body font-semibold text-ink">
            <HighlightedText text={person.name} ranges={match ? [match] : []} />
          </span>
        </div>
      ))}
      {empty ? (
        <div
          role="option"
          aria-disabled="true"
          aria-selected={false}
          data-testid="mention-empty"
          className="flex min-h-11 items-center px-3 text-meta text-muted"
        >
          {empty}
        </div>
      ) : null}
    </motion.div>
  );
}
