import type { Point } from "./geometry";
import { COPY_ROOT, drawnParent, eachCopied } from "./screenshot-nodes";

/**
 * Styles that put a page's copy where the page is on screen. The copy is a still document: it
 * has no scroll position, so scrolled rows start again at their first slide, and what was fixed
 * or stuck to the screen scrolls away with the page.
 */

/** How far off its place, in px, an element still counts as in it. */
const SLACK = 1.5;
/** More than rounding can add to a row of items, in px, and too little to see. */
const ROUNDING = 0.05;

/** Whether an element's own contents are scrolled. The page's scroll, on its root, isn't that. */
function isScrolled(element: Element): boolean {
  if (element === document.documentElement || element === document.scrollingElement) return false;
  return element.scrollLeft !== 0 || element.scrollTop !== 0;
}

/**
 * How far to move an element fixed to the screen in the copy, where it sits in the page (which
 * is moved up by its scroll) or in a scrolled element's child (moved too, below) instead.
 */
function fixedOffset(element: Element, root: Element): Point {
  let box = drawnParent(element) ?? root;
  for (let at = drawnParent(box); at && !isScrolled(at); at = drawnParent(at)) box = at;
  const { left, top } = box.getBoundingClientRect();
  return { x: -left, y: -top };
}

/** Whether an element has a box that pushes the next one along. */
function takesRoom(element: Element): boolean {
  return (
    element.getClientRects().length > 0 &&
    !/fixed|absolute/.test(getComputedStyle(element).position)
  );
}

/**
 * How far down a stuck element is from its own place in the page: the end of the element before
 * it, or its parent's top. 0 for one that isn't stuck to the top, in a column.
 */
function stuckOffset(element: Element, style: CSSStyleDeclaration): number {
  const inset = parseFloat(style.top);
  const rect = element.getBoundingClientRect();
  if (Number.isNaN(inset) || Math.abs(rect.top - inset) > SLACK) return 0;
  let before = element.previousElementSibling;
  while (before && !takesRoom(before)) before = before.previousElementSibling;
  const parent = drawnParent(element);
  if (!parent) return 0;
  const start = before
    ? before.getBoundingClientRect().bottom + parseFloat(getComputedStyle(before).marginBottom)
    : parent.getBoundingClientRect().top + parseFloat(getComputedStyle(parent).paddingTop);
  const y = rect.top - (start + parseFloat(style.marginTop));
  return y > SLACK ? y : 0;
}

/** Rules for the copy of `root` that `filter` leaves, drawn moved up by the page's own scroll. */
export function layoutCss(root: Element, filter: (node: Node) => boolean): string {
  // The page's overflow is the screen's, not a box around the page: as one, it would cut the
  // page off at the first screenful.
  let css = `${COPY_ROOT}{overflow:visible!important}`;
  if (getComputedStyle(root).overflow === "visible") {
    css += `${COPY_ROOT}>body{overflow:visible!important}`;
  }
  eachCopied(root, filter, (element, path) => {
    const rule = (declarations: string) => {
      css += `${path}{${declarations}}`;
    };
    const style = getComputedStyle(element);
    if (style.flexWrap !== "nowrap" && style.display.endsWith("flex")) {
      // Widths are copied rounded, so items that just fit their row could wrap onto the next.
      rule(`width:${parseFloat(style.width) + ROUNDING}px!important`);
    }
    if (style.position === "fixed") {
      // One with an offset parent is fixed to that, which a transform, say, makes its box.
      if ((element as HTMLElement).offsetParent) return;
      const offset = fixedOffset(element, root);
      // Margins, not a transform, which would make it the box its own fixed descendants sit in.
      const left = parseFloat(style.marginLeft) + offset.x;
      const top = parseFloat(style.marginTop) + offset.y;
      rule(`margin-left:${left}px!important;margin-top:${top}px!important`);
      return;
    }
    const stuck = style.position === "sticky" ? stuckOffset(element, style) : 0;
    if (stuck) rule(`position:relative!important;top:${stuck}px!important`);
    const parent = drawnParent(element);
    if (parent && isScrolled(parent)) {
      rule(`translate:${-parent.scrollLeft}px ${-parent.scrollTop}px!important`);
    }
  });
  return css;
}
