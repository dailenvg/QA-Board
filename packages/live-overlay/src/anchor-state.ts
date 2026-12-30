import { resolveAnchor, resolveSelector, type Size } from "@pinpoint/widget/core";
import { topAt } from "./hit";
import type { AnchorState, LiveAnchor } from "./protocol";

/**
 * Where a pin stands against its element (D33), and where it goes:
 * - `pending` until the page has settled (route.ts), so pins don't jump
 *   about while it loads;
 * - `missing` when the selector matches nothing;
 * - `hidden` when the element isn't rendered or has no box, or is
 *   transparent and its spot is either under something else that takes the
 *   click (a closed menu, say) or level with the viewport but off to its
 *   side (a closed panel), where no edge marker counts it;
 * - `occluded` when something else is on top of the pin's spot;
 * - `attached` otherwise. That includes a spot scrolled out of view above or
 *   below (the parent counts those at the edge), transparent or not, as with
 *   text that fades in on scroll; and a transparent element that takes the
 *   click itself, as a store's link over a photo does.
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

const RENDERED = { checkVisibilityCSS: true };
const OPAQUE = { ...RENDERED, checkOpacity: true };

/**
 * Whether the element can be seen, is only transparent (its own opacity or an ancestor's), or
 * isn't rendered. A browser without `checkVisibility` goes by the box alone.
 */
function sightOf(element: Element, rect: DOMRect): "seen" | "transparent" | "unrendered" {
  if (rect.width === 0 && rect.height === 0) return "unrendered";
  const checkable = element as { checkVisibility?: (options: object) => boolean };
  if (!checkable.checkVisibility || checkable.checkVisibility(OPAQUE)) return "seen";
  return checkable.checkVisibility(RENDERED) ? "transparent" : "unrendered";
}

/** Whether a coordinate is inside the viewport along an axis `size` long. */
function isWithin(at: number, size: number): boolean {
  return at >= 0 && at < size;
}

/**
 * Whether something other than `element` (or what's inside it) is on top at the point. Not when
 * nothing is, as at the viewport's very edge.
 */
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
  const sight = sightOf(element, rect);
  if (sight === "unrendered") return { state: "hidden", x, y, rect };
  if (!isWithin(y, viewport.height)) return { state: "attached", x, y, rect };
  const aside = !isWithin(x, viewport.width);
  const covered = !aside && isCovered(element, x, y, doc, own);
  if (sight === "transparent") {
    return { state: aside || covered ? "hidden" : "attached", x, y, rect };
  }
  return { state: covered ? "occluded" : "attached", x, y, rect };
}
