"use client";

import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { instant, spring } from "@/lib/motion";
import { buttonClass } from "../ui/button-styles";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import type { SortChoice, SortDirection, SortOptions, SortSpec } from "./sort-choice";

interface SortControlsProps<Key extends string> {
  sort: SortChoice<Key>;
  /** The list's keys in menu order, and what each one reads as. */
  options: SortOptions<Key>;
  onKey: (key: Key) => void;
  onReverse: () => void;
}

/** A key's two orders, the one it starts in first. */
function directions({ natural }: SortSpec): SortDirection[] {
  return natural === "asc" ? ["asc", "desc"] : ["desc", "asc"];
}

/**
 * How a list (a folder's projects, the Folders page's folders) is sorted: one button showing the
 * current choice, whose menu holds what to sort by and, under it, that key's two orders in words
 * ("Newest first", "Oldest first"). On phones the button shows the order as an arrow; its name
 * always says it in words.
 */
export function SortControls<Key extends string>({
  sort,
  options,
  onKey,
  onReverse,
}: SortControlsProps<Key>) {
  const spec = options.specs[sort.key];
  const order = spec.order[sort.direction];
  /** Announces the new order once the person has changed it (not on load). */
  const [changed, setChanged] = useState(false);
  const items: MenuItem[] = [
    ...options.keys.map((key) => ({
      label: options.specs[key].label,
      group: "Sort by",
      checked: key === sort.key,
      onSelect: () => {
        // The current key again keeps its order, rather than starting over in its natural one.
        if (key === sort.key) return;
        setChanged(true);
        onKey(key);
      },
    })),
    ...directions(spec).map((direction) => ({
      label: spec.order[direction],
      group: "Order",
      checked: direction === sort.direction,
      onSelect: () => {
        if (direction === sort.direction) return;
        setChanged(true);
        onReverse();
      },
    })),
  ];
  return (
    <div className="max-w-full">
      <Menu
        label={`Sort: ${spec.label}, ${order}`}
        sheetTitle="Sort"
        testId="sort-menu"
        className="max-w-full"
        // py-2: room around two lines, where large text wraps it; one line stays 44px tall.
        triggerClassName={`${buttonClass("secondary", "sm")} max-w-full py-2 aria-expanded:bg-hover`}
        triggerContent={
          <SortFace label={spec.label} order={order} descending={sort.direction === "desc"} />
        }
        items={items}
      />
      <p className="sr-only" aria-live="polite" data-testid="sort-status">
        {changed ? `Sorted by ${spec.label.toLowerCase()}. ${order}` : ""}
      </p>
    </div>
  );
}

/** The button's face: the key, then its order in words, or as an arrow on phones. */
function SortFace({
  label,
  order,
  descending,
}: {
  label: string;
  order: string;
  descending: boolean;
}) {
  const reduce = useReducedMotion();
  return (
    <>
      <Icon name="arrowUpDown" />
      <span className="min-w-0 wrap-break-word">{label}</span>
      <span className="font-medium whitespace-nowrap text-muted max-sm:hidden">{order}</span>
      {/* Points down for descending, up for ascending. */}
      <motion.span
        className="grid place-items-center text-muted sm:hidden"
        initial={false}
        animate={{ rotate: descending ? 0 : 180 }}
        transition={reduce ? instant : spring.ui}
      >
        <Icon name="arrowDown" />
      </motion.span>
    </>
  );
}
