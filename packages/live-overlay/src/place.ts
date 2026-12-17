import { computeAnchor, viewportSize, type Point } from "@pinpoint/widget/core";
import { elementLabel } from "./label";
import type { OverlayMessage } from "./protocol";

/** `pin-placed` for a point on `element`: its anchor, label, route and the viewport it was placed in. */
export function pinPlaced(
  win: Window,
  element: Element,
  point: Point,
  route: string,
): OverlayMessage {
  const viewport = viewportSize(win);
  const anchor = computeAnchor(element, point, viewport);
  const label = elementLabel(element);
  return {
    type: "pin-placed",
    anchor: label ? { ...anchor, label } : anchor,
    route,
    viewport: { width: Math.round(viewport.width), height: Math.round(viewport.height) },
  };
}
