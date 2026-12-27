"use client";

import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { instant, spring } from "@/lib/motion";
import { buttonClass } from "../ui/button-styles";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import type { SortChoice, SortOptions } from "./sort-choice";

interface SortControlsProps<Key extends string> {
  sort: SortChoice<Key>;
  /** The list's keys in menu order, and what each one reads as. */
  options: SortOptions<Key>;
  onKey: (key: Key) => void;
  onReverse: () => void;
}

/**
 * What a list (a folder's projects, the Overview's folders) is sorted by (a
 * menu of options), and a button that reverses the order. The button's face is the current order in words
 * ("Newest first", icon-only on phones) and that is its name too, so what you
 * see is what's read out; its tooltip, read as the description, says what a
 * press does ("Reverse order"). An arrow alone doesn't say which end is which. With large text
 * the two stack, and the menu's own label wraps, rather than run off the screen.
 */
export function SortControls<Key extends string>({
  sort,
  options,
  onKey,
  onReverse,
}: SortControlsProps<Key>) {
  const reduce = useReducedMotion();
  const spec = options.specs[sort.key];
  const order = spec.order[sort.direction];
  const label = `Sort: ${spec.label}`;
  /** Announces the new order once the person has changed it (not on load). */
  const [changed, setChanged] = useState(false);
  return (
    <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
      <Menu
        label={label}
        sheetTitle="Sort by"
        text={label}
        textClassName="min-w-0 wrap-break-word"
        icon="arrowUpDown"
        testId="sort-menu"
        triggerClassName={`${buttonClass("secondary", "sm")} max-w-full aria-expanded:bg-hover`}
        className="max-w-full"
        items={options.keys.map((key) => ({
          label: options.specs[key].label,
          checked: key === sort.key,
          onSelect: () => {
            setChanged(true);
            onKey(key);
          },
        }))}
      />
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          setChanged(true);
          onReverse();
        }}
        aria-label={`Order: ${order}`}
        title="Reverse order"
        data-testid="sort-direction"
        data-direction={sort.direction}
        className="max-sm:size-11 max-sm:px-0"
      >
        {/* Points down for descending, up for ascending. */}
        <motion.span
          className="grid place-items-center"
          initial={false}
          animate={{ rotate: sort.direction === "desc" ? 0 : 180 }}
          transition={reduce ? instant : spring.ui}
        >
          <Icon name="arrowDown" />
        </motion.span>
        <span className="whitespace-nowrap max-sm:hidden">{order}</span>
      </Button>
      <p className="sr-only" aria-live="polite" data-testid="sort-status">
        {changed ? `Sorted by ${spec.label.toLowerCase()}. ${order}` : ""}
      </p>
    </div>
  );
}
