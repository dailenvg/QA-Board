import { useEffect, useState, type RefObject } from "react";
import {
  fitLevelIn,
  gripPinch,
  pinchPoint,
  pinchSpan,
  pinchStart,
  pinchZoom,
  scrollToAnchor,
  type Anchor,
  type PinchGrip,
  type PinchSpan,
  type Zoom,
} from "./stage-zoom";

/** The composer and an open pin's popover, over the design but not of it: read, so the page zooms. */
const OVER_THE_DESIGN = '[role="dialog"]';

/** The page itself counts as zoomed past this scale: a hair over 1 is rounding. */
const PAGE_ZOOMED = 1.01;

interface PinchZoomOptions {
  /** The stage's scrolling `main`. */
  scroller: RefObject<HTMLElement | null>;
  /** The drawn surface, and its width in surface px. */
  surface: RefObject<HTMLElement | null>;
  width: RefObject<number | null>;
  /** The zoom drawn now. */
  zoom: RefObject<Zoom>;
  enabled: boolean;
  /** Draws `next`, another zoom, now, with a spot on the surface held under a point. */
  follow: (next: Zoom, held: Anchor) => void;
  /** A finger came off, on another zoom than they landed on: it's announced. */
  land: () => void;
}

interface Pinch {
  /** Its two fingers (`Touch.identifier`). */
  fingers: readonly [number, number];
  /** The surface they landed on. */
  on: HTMLElement;
  /** The zoom they landed on. */
  from: Zoom;
  grip: PinchGrip;
  /** Its fingers have moved far enough apart or together to zoom (`pinchStart`), not only scroll. */
  zooming: boolean;
  /** Where the fingers are, not drawn yet; null once it is. */
  moved: PinchSpan | null;
}

const at = (touch: Touch) => ({ x: touch.clientX, y: touch.clientY });

/** Its two fingers now; null once one has left the screen. */
function spanOf(touches: TouchList, [first, second]: Pinch["fingers"]): PinchSpan | null {
  const all = [...touches];
  const a = all.find(({ identifier }) => identifier === first);
  const b = all.find(({ identifier }) => identifier === second);
  return a && b ? pinchSpan(at(a), at(b)) : null;
}

/** The stage's width less the padding around the surface: what Fit fills, whatever the zoom now. */
function roomFor(drawn: HTMLElement, area: HTMLElement): number {
  let room = area.clientWidth;
  for (let box = drawn.parentElement; box; box = box.parentElement) {
    const { paddingLeft, paddingRight } = getComputedStyle(box);
    room -= parseFloat(paddingLeft) + parseFloat(paddingRight);
    if (box === area) break;
  }
  return room;
}

function keepFromBrowser(event: Event): void {
  // Not while the browser already scrolls: it no longer asks, and complains in the console.
  if (event.cancelable) event.preventDefault();
}

/** Whether the page itself is zoomed in, by a pinch elsewhere or in the browser's own way. */
function usePageZoomed(): boolean {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setZoomed(viewport.scale > PAGE_ZOOMED);
    update();
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);
  return zoomed;
}

/**
 * Two fingers on the stage zoom its surface around the point between them, and move it as they
 * move: the spot they landed on stays under them, once a frame at most. Fingers that only drift
 * apart a little as they move scroll it, at the zoom it had. One finger is left to the
 * browser, which scrolls. Fingers that pinched are no tap: nothing under them is pressed until
 * they're all off the screen. When the browser was already scrolling as the second finger landed
 * it goes on doing so, and each frame puts the spot back.
 *
 * Returns whether the surface takes pinches now (`touch-action` in globals.css keeps the browser
 * from zooming then). It leaves them to the browser over the composer and an open pin's popover,
 * and anywhere while the page itself is zoomed in: the stage fills a phone's screen then, and the
 * way back out has to work on it.
 */
export function usePinchZoom({
  scroller,
  surface,
  width,
  zoom,
  enabled,
  follow,
  land,
}: PinchZoomOptions): boolean {
  const pageZoomed = usePageZoomed();
  const pinchable = enabled && !pageZoomed;

  useEffect(() => {
    const area = scroller.current;
    if (!pinchable || !area) return;
    let pinch: Pinch | null = null;
    /** Fingers that pinched are still on the screen. */
    let held = false;
    let frame = 0;

    const draw = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!pinch?.moved || pinch.on !== surface.current) return;
      const { moved } = pinch;
      pinch.moved = null;
      const start = pinch.zooming ? null : pinchStart(pinch.grip.distance, moved.distance);
      if (start !== null) {
        pinch.grip = { ...pinch.grip, distance: start };
        pinch.zooming = true;
      }
      const { grip } = pinch;
      const next = pinch.zooming ? pinchZoom(grip, moved.distance) : pinch.from;
      const anchor = { on: grip.on, point: pinchPoint(grip, moved.middle) };
      if (next === zoom.current) scrollToAnchor(area, pinch.on, anchor);
      else follow(next, anchor);
    };
    const end = () => {
      if (!pinch) return;
      draw();
      const { from } = pinch;
      pinch = null;
      if (zoom.current !== from) land();
    };

    const onTouchStart = (event: TouchEvent) => {
      // One that lost a finger unseen (what it was on left the page) is over.
      if (pinch && !spanOf(event.touches, pinch.fingers)) end();
      if (pinch) {
        keepFromBrowser(event);
        return;
      }
      const [first, second, third] = event.touches;
      if (!second) held = false;
      const drawn = surface.current;
      if (!first || !second || third || !drawn || !width.current) return;
      const onDesign = ({ target }: Touch) =>
        target instanceof Element && area.contains(target) && !target.closest(OVER_THE_DESIGN);
      if (!onDesign(first) || !onDesign(second)) return;
      keepFromBrowser(event);
      held = true;
      const box = drawn.getBoundingClientRect();
      const fitWidth = zoom.current === "fit" ? box.width : roomFor(drawn, area);
      const fit = fitLevelIn(fitWidth, width.current);
      const span = pinchSpan(at(first), at(second));
      pinch = {
        fingers: [first.identifier, second.identifier],
        on: drawn,
        from: zoom.current,
        grip: gripPinch(box, width.current, fit, span),
        zooming: false,
        moved: null,
      };
    };
    const onTouchMove = (event: TouchEvent) => {
      const span = pinch && spanOf(event.touches, pinch.fingers);
      if (!pinch || !span) return;
      keepFromBrowser(event);
      pinch.moved = span;
      frame ||= requestAnimationFrame(draw);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (pinch && !spanOf(event.touches, pinch.fingers)) end();
      if (!held) return;
      // No click from a finger that pinched, on a pin or on the comment canvas.
      keepFromBrowser(event);
      held = event.touches.length > 0;
    };
    // Safari's own pinch. A Mac's trackpad fires it too, with no fingers on the screen.
    const onGesture = (event: Event) => {
      if (pinch) keepFromBrowser(event);
    };

    // Not passive, since Safari may start its own zoom whatever `touch-action` says; one finger's
    // moves are never held up, only looked at.
    const active = { passive: false };
    area.addEventListener("touchstart", onTouchStart, active);
    area.addEventListener("touchmove", onTouchMove, active);
    area.addEventListener("touchend", onTouchEnd, active);
    area.addEventListener("touchcancel", onTouchEnd, active);
    area.addEventListener("gesturestart", onGesture, active);
    area.addEventListener("gesturechange", onGesture, active);
    return () => {
      cancelAnimationFrame(frame);
      area.removeEventListener("touchstart", onTouchStart);
      area.removeEventListener("touchmove", onTouchMove);
      area.removeEventListener("touchend", onTouchEnd);
      area.removeEventListener("touchcancel", onTouchEnd);
      area.removeEventListener("gesturestart", onGesture);
      area.removeEventListener("gesturechange", onGesture);
    };
  }, [pinchable, scroller, surface, width, zoom, follow, land]);

  return pinchable;
}
