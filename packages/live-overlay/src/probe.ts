import type { Point } from "@pinpoint/widget/core";
import { topAt } from "./hit";
import { elementLabel } from "./label";
import { scrollBehavior } from "./motion";
import type { Outline } from "./outline";
import type { Post } from "./post";
import type { ScrollUnit } from "./protocol";

/**
 * The parent's keyboard crosshair, carried out in the page (M3, D34): focus
 * stays in the parent, which asks what's under a point (`probe-at`), places
 * a pin there (`place-at`, handled by the caller) or scrolls the page. Both
 * look past the overlay's own markers (`own`) to the page's element under them.
 */

/** How much of the viewport a page scroll moves: a little overlap keeps your place. */
const PAGE_STEP = 0.9;

/** The page's element at a point in the viewport, never the root or the overlay's markers. */
export function elementAt(doc: Document, point: Point, own: Element | null = null): Element | null {
  const element = topAt(doc, point.x, point.y, own);
  return element && element !== doc.documentElement ? element : null;
}

/** Answers `probe-at` with the element's label and box, and outlines it. */
export function probe(
  doc: Document,
  point: Point,
  outline: Outline,
  post: Post,
  own: Element | null = null,
): void {
  const element = elementAt(doc, point, own);
  if (!element) {
    outline.hide();
    post({ type: "probe-result", none: true });
    return;
  }
  const box = element.getBoundingClientRect();
  const rect = { x: box.left, y: box.top, width: box.width, height: box.height };
  outline.follow(element);
  post({ type: "probe-result", label: elementLabel(element), rect });
}

/** PageUp/PageDown, Home and End for the crosshair. */
export function scrollPage(win: Window, unit: ScrollUnit, direction: 1 | -1): void {
  const behavior = scrollBehavior(win);
  if (unit === "page") {
    win.scrollBy({ top: direction * win.innerHeight * PAGE_STEP, behavior });
    return;
  }
  const end = (win.document.scrollingElement ?? win.document.documentElement).scrollHeight;
  win.scrollTo({ top: unit === "home" ? 0 : end, behavior });
}
