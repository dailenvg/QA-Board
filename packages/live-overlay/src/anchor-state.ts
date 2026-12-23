import { resolveAnchor, resolveSelector, type Size } from "@pinpoint/widget/core";
import type { AnchorState, LiveAnchor } from "./protocol";

/**
 * Where a pin stands against its element (D33), and where it goes:
 * - `pending` until the page has settled (route.ts), so pins don't jump
 *   about while it loads;
 * - `missing` when the selector matches nothing;
 * - `hidden` when the element isn't rendered or has no box;
 * - `occluded` when something else is on top of the pin's spot;
 * - `attached` otherwise, including a spot scrolled out of view (the
 *   parent shows those at the edge).
 * The point is the anchor's spot in the element, in viewport CSS px; for a
 * missing or hidden element, the spot the anchor was placed at in the viewport.
 */

export interface AnchorReading {
  state: AnchorState;
  x: number;
  y: number;
  /** The element's box, when there's an element. */
  rect: DOMRect | null;
}

const VISIBILITY = { checkOpacity: true, checkVisibilityCSS: true };

function isRendered(element: Element, rect: DOMRect): boolean {
  if (rect.width === 0 && rect.height === 0) return false;
  const checkable = element as { checkVisibility?: (options: object) => boolean };
  return checkable.checkVisibility ? checkable.checkVisibility(VISIBILITY) : true;
}

function inViewport(x: number, y: number, viewport: Size): boolean {
  return x >= 0 && y >= 0 && x < viewport.width && y < viewport.height;
}

/** What's on top at the point, looking past `own` (the overlay's markers, on top of every pin). */
function topAt(doc: Document, x: number, y: number, own: Element | null): Element | null {
  const top = doc.elementFromPoint(x, y);
  if (!own || top !== own) return top;
  return doc.elementsFromPoint(x, y).find((element) => element !== own) ?? null;
}

/** Whether something other than `element` (or what's inside it) is on top at the point. */
function isCovered(
  element: Element,
  x: number,
  y: number,
  doc: Document,
  own: Element | null,
): boolean {
  const top = topAt(doc, x, y, own);
  return top !== null && top !== element && !element.contains(top);
}

export function readAnchor(
  anchor: LiveAnchor,
  viewport: Size,
  settled: boolean,
  doc: Document = document,
  own: Element | null = null,
): AnchorReading {
  const element = resolveSelector(anchor.selector, doc);
  const { x, y } = resolveAnchor(anchor, viewport, doc);
  const rect = element ? element.getBoundingClientRect() : null;
  if (!settled) return { state: "pending", x, y, rect };
  if (!element || !rect) return { state: "missing", x, y, rect };
  if (!isRendered(element, rect)) return { state: "hidden", x, y, rect };
  const covered = inViewport(x, y, viewport) && isCovered(element, x, y, doc, own);
  return { state: covered ? "occluded" : "attached", x, y, rect };
}
