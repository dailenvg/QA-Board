"use client";

import { motion, useIsPresent, type Variants } from "motion/react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import type { MenuAlign } from "./menu-fit";
import type { MenuPlacement } from "./menu-side";

/** Where a popup sits, on either side of its trigger. */
export const PLACEMENT_CLASS: Record<MenuPlacement, string> = {
  below: "top-full mt-1",
  above: "bottom-full mb-1",
};

const ALIGN_CLASS: Record<MenuAlign, string> = { end: "right-0", start: "left-0" };

function menuOrigin(side: MenuPlacement, align: MenuAlign): string {
  return `${side === "below" ? "top" : "bottom"} ${align === "end" ? "right" : "left"}`;
}

interface MenuPanelProps {
  ref: Ref<HTMLDivElement>;
  id: string;
  label: string;
  variants: Variants;
  side: MenuPlacement;
  align: MenuAlign;
  maxHeight: number | null;
  /** A menu of one row of options (the reaction picker); a column by default. */
  orientation?: "horizontal";
  /** Replaces the panel's default width (`w-max max-w-72 min-w-52`). */
  widthClass?: string;
  /** Px rightward from its `align`ed edge (`fittingShift`), for a menu lined up with neither. */
  shift?: number;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** The id of a note in the panel that describes it (`MenuProps.note`). */
  describedBy?: string;
  children: ReactNode;
}

/**
 * The open menu, anchored to its trigger (in the app layout, `MenuSheet` stands in). While it
 * fades out it takes no pointer events, so a quick tap just after a pick lands on what's under it
 * rather than picking again from the leaving items.
 */
export function MenuPanel({
  ref,
  id,
  label,
  variants,
  side,
  align,
  maxHeight,
  orientation,
  widthClass = "w-max max-w-72 min-w-52",
  shift = 0,
  onKeyDown,
  describedBy,
  children,
}: MenuPanelProps) {
  const present = useIsPresent();
  const offset = shift === 0 ? {} : align === "end" ? { right: -shift } : { left: shift };
  return (
    <motion.div
      ref={ref}
      id={id}
      role="menu"
      aria-label={label}
      aria-describedby={describedBy}
      aria-orientation={orientation}
      onKeyDown={onKeyDown}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      style={{
        transformOrigin: menuOrigin(side, align),
        maxHeight: maxHeight ?? undefined,
        ...offset,
      }}
      className={`absolute ${ALIGN_CLASS[align]} z-30 ${PLACEMENT_CLASS[side]} flex ${widthClass} flex-col rounded-tile bg-card p-2 shadow-pop ring-1 ring-line ${
        maxHeight === null ? "" : "overflow-y-auto overscroll-contain"
      } ${present ? "" : "pointer-events-none"}`}
    >
      {children}
    </motion.div>
  );
}
