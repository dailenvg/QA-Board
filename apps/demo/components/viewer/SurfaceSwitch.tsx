"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { usePopVariants } from "@/lib/motion";
import { SegmentedControl, type SegmentOption } from "../ui/SegmentedControl";
import type { SurfacePick } from "./surface";

interface SurfaceSwitchProps {
  /** What the stage shows now: the live site, or the snapshot (a pick, or the fallback). */
  value: SurfacePick;
  onChange: (pick: SurfacePick) => void;
  /** Why Live site can't be picked now, such as Comment mode before live pins (D50); null when it can. */
  liveUnavailable: string | null;
}

/**
 * The StageBar's "Review on" switch (W35, U3): the live site or its
 * snapshot, apart from Browse and Comment. Icon-only on phones; the names
 * stay for screen readers and tooltips. Tapping Live site while it can't be
 * picked shows why, as Menu does for a disabled trigger, since touch has no
 * tooltip; a tap anywhere else, or focus leaving, hides it.
 */
export function SurfaceSwitch({ value, onChange, liveUnavailable }: SurfaceSwitchProps) {
  const [explaining, setExplaining] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const pop = usePopVariants();
  const showReason = explaining && liveUnavailable !== null;

  useEffect(() => {
    if (!showReason) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setExplaining(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showReason]);

  const options: ReadonlyArray<SegmentOption<SurfacePick>> = [
    {
      value: "live",
      label: "Live site",
      icon: "globe",
      title: "Live site",
      testId: "surface-live",
      disabled: liveUnavailable !== null,
      disabledReason: liveUnavailable ?? undefined,
    },
    {
      value: "snapshot",
      label: "Snapshot",
      icon: "camera",
      title: "Snapshot",
      testId: "surface-snapshot",
    },
  ];
  return (
    <div
      ref={root}
      className="relative shrink-0"
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget)) setExplaining(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && showReason) {
          event.stopPropagation();
          setExplaining(false);
        }
      }}
    >
      <SegmentedControl
        label="Review on"
        layoutId="viewer-surface-thumb"
        labels="sm"
        value={value}
        onChange={(pick) => {
          setExplaining(false);
          onChange(pick);
        }}
        onDisabledPress={() => setExplaining((shown) => !shown)}
        options={options}
      />
      <AnimatePresence>
        {showReason ? (
          // Visual only: screen readers already hear the reason as the option's description.
          <motion.p
            key="reason"
            aria-hidden="true"
            data-testid="surface-live-reason"
            variants={pop}
            initial="hidden"
            animate="visible"
            exit="exit"
            style={{ transformOrigin: "top left" }}
            className="absolute top-full left-0 z-30 mt-1 w-max max-w-64 rounded-tile bg-inv px-4 py-2 text-meta font-medium text-on-inv shadow-pop"
          >
            {liveUnavailable}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
