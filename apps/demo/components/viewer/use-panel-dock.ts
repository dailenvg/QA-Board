import { useIsPresent } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { SIDEWAYS_PHONE_QUERY } from "@/lib/app-layout";
import { useDockAboveKeyboard } from "@/lib/use-fit-above-keyboard";
import { useMediaQuery } from "@/lib/use-media-query";
import { dockSide } from "./popover-side";
import type { PinPoint } from "./types";
import { useStageZoomSurface } from "./use-stage-zoom";

/** The edge of the screen it's docked to; null when it's beside its pin. */
export type PanelDock = "bottom" | "left" | "right" | null;

/**
 * Docked to a side: as tall as the screen has room for under the top bar (`--top-bar-bottom`, set
 * by the viewer), or over it when that's too short to read in, and narrow enough to stay in its
 * half of the screen. It scrolls inside.
 */
const SIDE_DOCK =
  "fixed bottom-safe-3 h-[max(10rem,calc(100dvh-var(--top-bar-bottom,0px)-0.75rem-max(0.75rem,var(--safe-bottom))))] max-h-(--dock-max) w-76 max-w-(--side-dock-width) overflow-y-auto overscroll-contain";

const DOCK_CLASS = {
  bottom: "fixed inset-x-safe-3 bottom-safe-3 overflow-y-auto overscroll-contain",
  left: `${SIDE_DOCK} left-safe-3`,
  right: `${SIDE_DOCK} right-safe-3`,
} as const;

interface DockedPanel {
  dock: PanelDock;
  /** Where it goes and how it scrolls while docked; the caller caps its height at the bottom. */
  dockClass: string;
  /** Docked to a side, it pops from the side its pin is on. */
  dockOrigin: string | undefined;
}

/**
 * Where the pin's popover and the draft's composer (`panel`, inside the pins' layer) dock: to the
 * bottom of an upright phone; to the side of a sideways one, away from the pin; else nowhere, and
 * they open beside it. The side is chosen as it opens, or as the phone is turned, and kept while
 * the stage scrolls or zooms. Docked, it stays above an on-screen keyboard; docked to a side, the
 * zoom control steps aside until it closes. `at` is the pin's place in %, null without one on the
 * stage; `bottomMax` caps the height at the bottom.
 */
export function usePanelDock(
  panel: RefObject<HTMLElement | null>,
  at: PinPoint | null,
  bottomMax: string,
): DockedPanel {
  const roomy = useMediaQuery("(min-width: 640px)");
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY);
  const present = useIsPresent();
  const { coverControl } = useStageZoomSurface();
  const [side, setSide] = useState<"left" | "right">("right");
  const x = at?.x ?? null;
  const pinX = useRef(x);
  useEffect(() => {
    pinX.current = x;
  });

  // Before paint, so it never shows on the wrong side first.
  useLayoutEffect(() => {
    const layer = panel.current?.parentElement?.getBoundingClientRect();
    if (!sideways || !layer || pinX.current === null) return;
    setSide(dockSide(layer.left + (layer.width * pinX.current) / 100, window.innerWidth));
  }, [panel, sideways]);

  useEffect(() => {
    const node = panel.current;
    if (!sideways || !present || !node) return;
    // Focus in the zoom control (the phone turned under it) moves here rather than going with it.
    if (document.activeElement?.closest("[data-zoom-control]")) {
      node.focus();
      if (document.activeElement !== node) node.querySelector("textarea")?.focus();
    }
    return coverControl();
  }, [panel, sideways, present, coverControl]);

  const dock = sideways ? side : roomy ? null : "bottom";
  useDockAboveKeyboard(panel, dock !== null, sideways ? "var(--dock-max)" : bottomMax);
  return {
    dock,
    dockClass: dock ? DOCK_CLASS[dock] : "",
    dockOrigin: dock === "right" ? "left center" : dock === "left" ? "right center" : undefined,
  };
}
