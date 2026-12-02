import type { PinPoint } from "./types";

/** How far, in px, a mouse or pen goes before a press on a pin becomes a drag (D46). */
export const DRAG_THRESHOLD = 4;

/** Whether a press has travelled far enough (`travel`, px) to lift the pin. */
export function pastThreshold(travel: PinPoint): boolean {
  return Math.hypot(travel.x, travel.y) >= DRAG_THRESHOLD;
}

const clamp = (value: number) => Math.min(100, Math.max(0, value));
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Where a dragged pin lands: its place (`start`, percentages of the surface) plus the
 * pointer's travel (px), kept on the surface `box`, rounded as placing a pin rounds. `offset`
 * is that landing place's distance from `start` in px: what the pin is shifted by while it's
 * dragged, so it drops exactly where it was shown.
 */
export function dragPlace(
  start: PinPoint,
  travel: PinPoint,
  box: Pick<DOMRect, "width" | "height">,
): { point: PinPoint; offset: PinPoint } {
  const point = {
    x: round(clamp(start.x + (travel.x / box.width) * 100)),
    y: round(clamp(start.y + (travel.y / box.height) * 100)),
  };
  return {
    point,
    offset: {
      x: ((point.x - start.x) / 100) * box.width,
      y: ((point.y - start.y) / 100) * box.height,
    },
  };
}

/**
 * How far a pin that moved from `from` to `to` (percentages of `box`) must be shifted, in px,
 * to show where it was: the start of its glide to its new place (U14).
 */
export function glideFrom(from: PinPoint, to: PinPoint, box: Pick<DOMRect, "width" | "height">) {
  return {
    x: ((from.x - to.x) / 100) * box.width,
    y: ((from.y - to.y) / 100) * box.height,
  };
}
