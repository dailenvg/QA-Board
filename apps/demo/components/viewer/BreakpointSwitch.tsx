"use client";

import { useRef } from "react";
import {
  BREAKPOINT_LABEL,
  BREAKPOINTS,
  BREAKPOINT_WIDTH,
  type Breakpoint,
} from "@/lib/store/breakpoints";
import type { IconName } from "../ui/Icon";
import { Menu, type MenuHandle } from "../ui/Menu";
import { SegmentedControl } from "../ui/SegmentedControl";
import { useTopBarItem, useTopBarItems } from "./top-bar-items";

interface BreakpointSwitchProps {
  value: Breakpoint;
  onChange: (breakpoint: Breakpoint) => void;
  /** Active comments at each breakpoint. */
  counts: Readonly<Record<Breakpoint, number>>;
}

/** Each breakpoint's icon, on the switch and on cards that name their breakpoint. */
export const BREAKPOINT_ICON: Record<Breakpoint, IconName> = {
  desktop: "monitor",
  tablet: "tablet",
  mobile: "smartphone",
};

const OPTIONS: ReadonlyArray<{ value: Breakpoint; label: string; icon: IconName }> =
  BREAKPOINTS.map((value) => ({
    value,
    label: BREAKPOINT_LABEL[value],
    icon: BREAKPOINT_ICON[value],
  }));

/**
 * Which device width a website is reviewed at, with each one's active
 * comments. Icon-only below `xl`, and without the count chips on phones, so
 * the top bar's rows don't grow; names and counts stay in the accessible
 * names (and the names in tooltips). On a phone held sideways, a menu of the
 * same choices instead, opened from the bar's "..." menu.
 */
export function BreakpointSwitch({ value, onChange, counts }: BreakpointSwitchProps) {
  const bar = useTopBarItems();
  const menu = useRef<MenuHandle>(null);
  useTopBarItem("screen-size", {
    label: `Screen size: ${BREAKPOINT_LABEL[value]}`,
    icon: BREAKPOINT_ICON[value],
    onSelect: () => menu.current?.open(bar?.trigger()),
    testId: "top-bar-screen-size",
  });
  return (
    <>
      <SegmentedControl
        label="Breakpoint"
        className="sideways-phone:hidden"
        layoutId="viewer-breakpoint-thumb"
        labels="wide"
        counts="sm"
        value={value}
        onChange={onChange}
        options={OPTIONS.map((option) => ({
          ...option,
          title: `${option.label}, ${BREAKPOINT_WIDTH[option.value]}px wide`,
          count: counts[option.value],
          countLabel: counts[option.value] === 1 ? "active comment" : "active comments",
          testId: `breakpoint-${option.value}`,
        }))}
      />
      {/* Its trigger never shows: "..." opens it, as a sheet of its own. */}
      <Menu
        className="hidden"
        label="Screen size"
        handle={menu}
        items={OPTIONS.map((option) => ({
          id: option.value,
          label: option.label,
          count: counts[option.value] || undefined,
          name: counts[option.value]
            ? `${option.label}, ${counts[option.value]} active ${counts[option.value] === 1 ? "comment" : "comments"}`
            : undefined,
          checked: option.value === value,
          onSelect: () => onChange(option.value),
          testId: `screen-size-${option.value}`,
        }))}
      />
    </>
  );
}
