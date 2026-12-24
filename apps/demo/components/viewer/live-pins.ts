import type { AnchorState, PinReport, PinRequest } from "@pinpoint/live-overlay/protocol";
import { normaliseRoute } from "@/lib/live/comment-live";
import type { Comment } from "@/lib/store/types";
import type { PinPoint } from "./types";

/**
 * Pins on the live site (M4, D33): which comments the live stage pins, where
 * the overlay last reported each one, and what that means on the stage. The
 * overlay reports in the frame's CSS px; the parent keeps them in % of the
 * frame's box (for the edge markers and the popover), so they hold at any
 * scale. Client-safe.
 */

/** The frame's viewport in CSS px: the breakpoint's width, and the height it's shown at. */
export interface FrameViewport {
  width: number;
  height: number;
}

/** A comment's pin as the parent knows it: where the overlay last put it, in % of the frame. */
export interface LivePin {
  comment: Comment;
  at: PinPoint;
  state: AnchorState;
}

/** Each edge's pins out of view, and the one nearest to it. */
export interface EdgeMarker {
  count: number;
  nearestId: string;
}

export interface EdgeMarkers {
  above: EdgeMarker | null;
  below: EdgeMarker | null;
}

/**
 * The surface key of a route on the live site (`surfaceKey`, `commentSurfaceKey`): routes that
 * show the same page share it (D16), so a pin placed on `/pricing/` shows on `/pricing`.
 */
export function liveKey(route: string): string {
  return `live:${normaliseRoute(route)}`;
}

/** Whether a surface key is a page of the live site's (`liveKey`). */
export function isLiveKey(key: string): boolean {
  return key.startsWith("live:");
}

/** What the overlay is asked to track: each pinned comment's id and anchor. */
export function pinRequests(pins: readonly Comment[]): PinRequest[] {
  return pins.flatMap((comment) =>
    comment.live ? [{ id: comment.id, anchor: comment.live.anchor }] : [],
  );
}

/**
 * The stage's pins with the overlay's last reports merged in. A pin the overlay hasn't reported
 * yet is `pending`: it isn't drawn until it is, never at its old spot in the viewport (D33).
 */
export function mergeReports(
  pins: readonly Comment[],
  reports: ReadonlyMap<string, PinReport>,
  viewport: FrameViewport,
): LivePin[] {
  return pins.map((comment) => {
    const report = reports.get(comment.id);
    if (!report || viewport.width <= 0 || viewport.height <= 0) {
      return { comment, at: { x: 0, y: 0 }, state: "pending" };
    }
    return {
      comment,
      at: { x: (report.x / viewport.width) * 100, y: (report.y / viewport.height) * 100 },
      state: report.state,
    };
  });
}

/** Whether a pin in this state is drawn on its element: attached, or covered (dashed). */
export function isDrawn(state: AnchorState): boolean {
  return state === "attached" || state === "occluded";
}

/** Whether a drawn pin's point is inside the frame's viewport, top to bottom. */
export function inView(pin: Pick<LivePin, "at">): boolean {
  return pin.at.y >= 0 && pin.at.y <= 100;
}

function nearest(pins: readonly LivePin[], distance: (pin: LivePin) => number): EdgeMarker | null {
  if (pins.length === 0) return null;
  const closest = pins.reduce((best, pin) => (distance(pin) < distance(best) ? pin : best));
  return { count: pins.length, nearestId: closest.comment.id };
}

/** The drawn pins scrolled out of view above and below (U7): one marker per edge. */
export function edgeMarkers(pins: readonly LivePin[]): EdgeMarkers {
  const drawn = pins.filter((pin) => isDrawn(pin.state));
  return {
    above: nearest(
      drawn.filter((pin) => pin.at.y < 0),
      (pin) => -pin.at.y,
    ),
    below: nearest(
      drawn.filter((pin) => pin.at.y > 100),
      (pin) => pin.at.y - 100,
    ),
  };
}

/** A point kept on the stage, for a popover whose pin has gone past an edge (M4). */
export function clampToStage({ x, y }: PinPoint): PinPoint {
  return { x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) };
}

/**
 * Where a draft placed on the live site is drawn (U32): where the overlay last reported it, as
 * it follows its element, or where it was placed until the overlay has. Null while its element
 * is gone or out of the page's layout (no pin, as for a comment's).
 */
export function draftPoint(
  placed: PinPoint,
  report: PinReport | undefined,
  viewport: FrameViewport,
): PinPoint | null {
  if (!report || viewport.width <= 0 || viewport.height <= 0) return placed;
  if (!isDrawn(report.state)) return null;
  return { x: (report.x / viewport.width) * 100, y: (report.y / viewport.height) * 100 };
}
