"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";
import { useRevealVariants } from "@/lib/motion";
import { relativeTime } from "@/lib/relative-time";
import { Icon, type IconName } from "../ui/Icon";
import type { Placement } from "./surface";

interface ChipCopy {
  icon: IconName;
  label: string;
  hint: string;
  /** A route after the label: cut from the start, so the page itself stays in view. */
  route?: string;
}

function copyFor(placement: Placement, now: number): ChipCopy {
  switch (placement.kind) {
    case "frame":
      return {
        icon: "globe",
        label: "Live page",
        // W56: with live websites on there's no plain frame to draw it on (U34).
        hint: placement.listOnly
          ? "Placed before Squint took snapshots. It can't be shown on the live site, only here."
          : "Placed on the live site before Squint took snapshots. Its pin shows in Browse mode, over the visible frame, so it may not line up after you scroll.",
      };
    case "earlier":
      return {
        icon: "history",
        label: `Earlier snapshot · ${relativeTime(placement.at, now)}`,
        hint: "Placed on an earlier snapshot. Select the comment to see it there.",
      };
    case "missing":
      return {
        icon: "alert",
        label: "Snapshot unavailable",
        hint: "The snapshot this pin was placed on isn't available anymore.",
      };
    // W59.
    case "snapshot":
      return {
        icon: "camera",
        label: "Snapshot",
        hint: "Placed on the latest snapshot. Select the comment to see it there.",
      };
    // W10.
    case "route":
      return {
        icon: "globe",
        label: "On",
        hint: `Placed on ${placement.route}. Select the comment to go to that page.`,
        route: placement.route,
      };
    // W9.
    case "not-found":
      return {
        icon: "alert",
        label: "Element not found",
        hint: "Squint can't find the element this pin was placed on. The page may have changed since.",
      };
    // W41.
    case "hidden":
      return {
        icon: "eyeSlash",
        label: "Element hidden",
        hint: "The element this pin is on is hidden right now, for example inside a closed menu. Open it on the site to see the pin.",
      };
  }
}

/**
 * Says where a comment's pin lives when it isn't on the current snapshot. The
 * chip is a disclosure: tapping it shows the explanation, so touch users get it
 * too (no hover title). `relative` lifts it above the card's select overlay.
 */
export function PlacementChip({
  id,
  placement,
  now,
}: {
  id: string;
  placement: Placement;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const variants = useRevealVariants();
  const copy = copyFor(placement, now);
  return (
    <div className="relative mt-1">
      <button
        type="button"
        id={id}
        aria-expanded={open}
        aria-controls={hintId}
        onClick={() => setOpen((value) => !value)}
        data-testid="placement-chip"
        data-placement={placement.kind}
        className="group/chip -ml-1 inline-flex min-h-11 max-w-full items-center rounded-pill px-1 focus-visible:outline-none"
      >
        <span className="inline-flex max-w-full items-center gap-2 rounded-pill bg-seg px-3 py-1 text-label font-semibold text-ink-2 transition-colors group-hover/chip:bg-hover group-active/chip:bg-line pointer-coarse:group-active/chip:bg-line-strong group-focus-visible/chip:ring-2 group-focus-visible/chip:ring-focus">
          <Icon name={copy.icon} className="size-3.5 shrink-0" />
          {copy.route ? (
            <span className="flex min-w-0">
              <span className="shrink-0 whitespace-pre">{copy.label} </span>
              {/* Cut from the start: right-to-left overflow, with the route kept left-to-right. */}
              <span className="min-w-0 truncate [direction:rtl]">
                <bdi dir="ltr">{copy.route}</bdi>
              </span>
            </span>
          ) : (
            <span className="truncate">{copy.label}</span>
          )}
          <Icon name={open ? "chevronUp" : "chevronDown"} className="size-3.5 shrink-0" />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.p
            key="hint"
            id={hintId}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            data-testid="placement-hint"
            className="text-meta text-muted"
          >
            {copy.hint}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
