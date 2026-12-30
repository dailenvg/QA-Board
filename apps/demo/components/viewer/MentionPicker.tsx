"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { instant, spring, usePopVariants } from "@/lib/motion";
import { safeInsets } from "@/lib/safe-area";
import { useIsClient } from "@/lib/use-is-client";
import { HighlightedText } from "../search/HighlightedText";
import { fittingSide } from "../ui/menu-fit";
import { cappedHeight, chooseSide, MIN_CAPPED_HEIGHT, type MenuPlacement } from "../ui/menu-side";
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
 * it covers the composer instead, by the field: above it (over the composer's top) unless there's
 * more room below it, and never taller than what's visible on that side, so no row is hidden
 * under the browser's bar or the keyboard.
 */
function dockedFit(dock: HTMLElement, anchor: HTMLElement | null): Fit {
  const box = dock.getBoundingClientRect();
  const field = anchor?.getBoundingClientRect() ?? box;
  const viewport = window.visualViewport;
  const top = Math.max(viewport?.offsetTop ?? 0, safeInsets().top) + EDGE;
  const bottom = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - EDGE;
  const place = {
    position: "fixed",
    left: field.left,
    width: Math.min(field.width, MAX_WIDTH),
  } as const;
  const aboveDock = box.top - GAP - top;
  if (aboveDock >= MIN_CAPPED_HEIGHT) {
    return {
      kind: "docked",
      style: {
        ...place,
        bottom: window.innerHeight - box.top + GAP,
        maxHeight: aboveDock,
        transformOrigin: "bottom left",
      },
    };
  }
  const aboveField = field.top - GAP - top;
  const belowField = bottom - field.bottom - GAP;
  if (aboveField >= MIN_CAPPED_HEIGHT || aboveField >= belowField) {
    return {
      kind: "docked",
      style: {
        ...place,
        bottom: window.innerHeight - field.top + GAP,
        maxHeight: Math.max(0, aboveField),
        transformOrigin: "bottom left",
      },
    };
  }
  return {
    kind: "docked",
    style: {
      ...place,
      top: field.bottom + GAP,
      maxHeight: belowField,
      transformOrigin: "top left",
    },
  };
}

/**
 * By the field: `fittingSide`'s side and cap, with what an on-screen keyboard (or a pinch zoom)
 * hides taken off the room. Phones shrink only the visual viewport, so a field just above the
 * keyboard would otherwise open its list below, behind the keys.
 */
function fieldFit(anchor: HTMLElement | null, panel: HTMLElement | null): Fit {
  const fit = fittingSide("below", anchor, panel);
  const viewport = window.visualViewport;
  const box = anchor?.getBoundingClientRect();
  if (!viewport || !panel || !box?.height) return { kind: "field", ...fit };
  const top = viewport.offsetTop;
  const bottom = top + viewport.height;
  // All of the screen is visible: `fittingSide` measured against it already.
  if (top <= 0 && bottom >= window.innerHeight) return { kind: "field", ...fit };
  const needed = panel.scrollHeight + GAP + EDGE;
  const room = { above: box.top - top, below: bottom - box.bottom };
  const side = chooseSide(fit.side, room, needed);
  const cap = cappedHeight(side, room, needed, GAP + EDGE);
  const kept = side === fit.side ? fit.maxHeight : null;
  return {
    kind: "field",
    side,
    maxHeight: cap === null ? kept : kept === null ? cap : Math.min(cap, kept),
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
    if (!dock) {
      setFit(fieldFit(anchorRef.current, panelRef.current));
      return;
    }
    // Fixed to the screen, so it follows on its own: the keyboard opening, changing height or
    // the visible area scrolling (the composer's own listeners, added first, have moved it by
    // then), and the composer scrolling under it.
    const refit = () => setFit(dockedFit(dock, anchorRef.current));
    refit();
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", refit);
    viewport?.addEventListener("scroll", refit);
    window.addEventListener("resize", refit);
    // Captured: docked to a side, it's the composer's fields that scroll, inside it.
    dock.addEventListener("scroll", refit, true);
    return () => {
      viewport?.removeEventListener("resize", refit);
      viewport?.removeEventListener("scroll", refit);
      window.removeEventListener("resize", refit);
      dock.removeEventListener("scroll", refit, true);
    };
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
          className="relative flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-row px-3 transition-colors pointer-coarse:active:bg-brand-soft"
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
