/** Below the trigger, or above it for a trigger at the foot of the screen. */
export type MenuPlacement = "below" | "above";

/**
 * The side a menu opens on, from the room (px) on each side of its trigger
 * and the room it `needs`: `preferred` when it fits there; else the other
 * side when it fits there; else, fitting neither (a short scroller, such as a
 * phone's docked popover), the side with more room, so less of it is cut off.
 */
export function chooseSide(
  preferred: MenuPlacement,
  room: Record<MenuPlacement, number>,
  needs: number,
): MenuPlacement {
  const other: MenuPlacement = preferred === "above" ? "below" : "above";
  if (room[preferred] >= needs) return preferred;
  if (room[other] >= needs) return other;
  return room[other] > room[preferred] ? other : preferred;
}

/** The least a capped menu keeps, in px: about three items and its padding, so it still reads as a menu. */
export const MIN_CAPPED_HEIGHT = 160;

/**
 * How tall a menu may be on `side`: null when it fits there whole (`needs`: its height plus
 * `margin`, its gap and edge room); else the room there less `margin`, never under
 * `MIN_CAPPED_HEIGHT`, so it scrolls inside itself instead of being cut off by the scroller
 * around it (a phone's docked pin popover, a short comment list).
 */
export function cappedHeight(
  side: MenuPlacement,
  room: Record<MenuPlacement, number>,
  needs: number,
  margin: number,
): number | null {
  if (room[side] >= needs) return null;
  return Math.max(MIN_CAPPED_HEIGHT, Math.floor(room[side] - margin));
}

/**
 * How far (px, rightward) to slide a menu whose left edge is at `left` so it lies inside
 * `bounds` with `edge` room each side: 0 when it already does; centred in them when it's wider
 * than that room, so neither side is cut more than the other.
 */
export function slideInto(
  left: number,
  width: number,
  bounds: { left: number; right: number },
  edge: number,
): number {
  const low = bounds.left + edge;
  const high = bounds.right - edge;
  const target =
    width > high - low
      ? bounds.left + (bounds.right - bounds.left - width) / 2
      : Math.min(Math.max(left, low), high - width);
  return Math.round(target - left);
}

/**
 * How far (px, downward) a scroller showing `bounds` scrolls so a menu from `top` to `bottom`
 * shows whole: 0 when it does, else just enough, with up to `edge` room each side (less when
 * that room isn't there, as for one row in a pin popover's short body), and its top first for
 * one taller than the scroller.
 */
export function scrollToShow(
  top: number,
  bottom: number,
  bounds: { top: number; bottom: number },
  edge: number,
): number {
  const room = Math.max(0, Math.min(edge, (bounds.bottom - bounds.top - (bottom - top)) / 2));
  if (top < bounds.top + room) return Math.floor(top - bounds.top - room);
  if (bottom > bounds.bottom - room) {
    return Math.ceil(Math.min(bottom - bounds.bottom + room, top - bounds.top - room));
  }
  return 0;
}
