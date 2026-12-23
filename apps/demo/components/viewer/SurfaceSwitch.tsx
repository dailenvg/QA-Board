"use client";

import { SegmentedControl, type SegmentOption } from "../ui/SegmentedControl";
import type { SurfacePick } from "./surface";

interface SurfaceSwitchProps {
  /** What the stage shows now: the live site, or the snapshot (a pick, or the fallback). */
  value: SurfacePick;
  onChange: (pick: SurfacePick) => void;
}

const OPTIONS: ReadonlyArray<SegmentOption<SurfacePick>> = [
  { value: "live", label: "Live site", icon: "globe", title: "Live site", testId: "surface-live" },
  {
    value: "snapshot",
    label: "Snapshot",
    icon: "camera",
    title: "Snapshot",
    testId: "surface-snapshot",
  },
];

/**
 * The StageBar's "Review on" switch (W35, U3): the live site or its
 * snapshot, apart from Browse and Comment, in either mode. Icon-only on
 * phones; the names stay for screen readers and tooltips.
 */
export function SurfaceSwitch({ value, onChange }: SurfaceSwitchProps) {
  return (
    <div className="relative shrink-0">
      <SegmentedControl
        label="Review on"
        layoutId="viewer-surface-thumb"
        labels="sm"
        value={value}
        onChange={onChange}
        options={OPTIONS}
      />
    </div>
  );
}
