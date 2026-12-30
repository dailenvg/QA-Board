"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { SIDEWAYS_PHONE_QUERY } from "@/lib/app-layout";
import { useRootFontSize } from "@/lib/root-font-size";
import { useMediaQuery } from "@/lib/use-media-query";
import { StageZoomContext, useStageZoom } from "./use-stage-zoom";
import { ZoomControl } from "./ZoomControl";

/**
 * The least height, in rem, of a stage a pin can be scrolled clear of the zoom control on: the
 * control and its inset (4.5rem), and a pin with the gap above it (3.25rem, `ViewerStageArea`).
 */
const ROOM_FOR_BOTH = 7.75;

interface StageZoomProps {
  /** The stage's scrolling `main`, which zooming and Space-drag scroll. */
  scroller: RefObject<HTMLElement | null>;
  /** The stage shows an image, a PDF page or a snapshot: not a live website's frame. */
  zoomable: boolean;
  /** The stage. */
  children: ReactNode;
}

/**
 * The stage with its zoom (`useStageZoom`): surfaces in it draw at the zoom, and the zoom
 * control floats over its bottom right corner. Zooming re-renders the surface and the control,
 * not the viewer around them. While Space is held over a surface that overflows, the hand
 * shows over the stage.
 *
 * On a phone held sideways the stage can be too short to scroll a pin out from under the control,
 * so there the control is its level alone, beside the stage rather than over it.
 *
 * It also sets `--stage-width`, the stage's visible width (less its scrollbar), so the snapshot
 * bar keeps to it on a snapshot zoomed wider, and `--stage-height`, its visible height, which a
 * sideways phone's scroll padding depends on (`ViewerStageArea`). Not a CSS container on the
 * stage: a container applies layout containment, which would make the stage the containing block
 * of the phone's docked composer and pin popover (`fixed`) and a stacking context under this zoom
 * control.
 */
export function StageZoom({ scroller, zoomable, children }: StageZoomProps) {
  const stage = useStageZoom(scroller);
  const root = useRef<HTMLDivElement>(null);
  // The control waits for a surface to zoom, so it never offers dead buttons while the first
  // one loads or when one can't be shown. Once there was one, it stays through the next one's
  // loading (another page or snapshot), rather than leaving and coming back on every change.
  const [hadSurface, setHadSurface] = useState(false);
  const keepsSurface = zoomable && (hadSurface || stage.attached);
  if (keepsSurface !== hadSurface) setHadSurface(keepsSurface);
  const shown = zoomable && !stage.missing && (stage.attached || hadSurface);

  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY);
  const rem = useRootFontSize();
  /** The stage's visible height; null until it's measured. */
  const [height, setHeight] = useState<number | null>(null);
  // Kept while a panel has the control's room, so the design doesn't change size under it.
  const beside = shown && sideways && height !== null && height < ROOM_FOR_BOTH * rem;

  useLayoutEffect(() => {
    const area = scroller.current;
    const node = root.current;
    if (!area || !node) return;
    const observer = new ResizeObserver(() => {
      node.style.setProperty("--stage-width", `${area.clientWidth}px`);
      node.style.setProperty("--stage-height", `${area.clientHeight}px`);
      setHeight(area.clientHeight);
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [scroller]);

  return (
    <StageZoomContext value={stage.surface}>
      <div
        ref={root}
        data-pan={stage.pan}
        data-pinchable={stage.pinchable || undefined}
        className={`relative flex min-h-0 min-w-0 flex-1 flex-col data-[pan=armed]:**:cursor-grab! data-[pan=dragging]:select-none data-[pan=dragging]:**:cursor-grabbing! ${
          // Beside the stage, the snapshot bar has no room to leave it (`SnapshotBar`).
          beside ? "pr-20 [--zoom-room:0.25rem]" : ""
        }`}
      >
        {children}
        <ZoomControl
          shown={shown}
          covered={stage.covered}
          beside={beside}
          zoom={stage.zoom}
          effective={stage.effective}
          announced={stage.announced}
          onZoomIn={stage.zoomIn}
          onZoomOut={stage.zoomOut}
          onZoomTo={stage.zoomTo}
        />
      </div>
    </StageZoomContext>
  );
}
