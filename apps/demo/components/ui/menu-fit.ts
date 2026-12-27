import { safeInsets } from "@/lib/safe-area";
import { cappedHeight, chooseSide, scrollToShow, slideInto, type MenuPlacement } from "./menu-side";

/**
 * Where a popup floating by its trigger fits: the side it opens on, its cap there, and the edge
 * it lines up with, measured against the screen, a clipping scroller or its dialog. Menus use it,
 * and so does the mention picker under a text field.
 */

/**
 * Which of the trigger's edges the menu lines up with: its right edge (`end`), or its left
 * edge (`start`) for a trigger near the left of the screen, such as the label filter once it
 * wraps under the status filter on a phone.
 */
export type MenuAlign = "end" | "start";

/** The gap between the trigger and the menu (`mt-1` / `mb-1`). */
const GAP = 4;
/** Room the menu keeps from the edge of the screen (or its dialog). */
const EDGE = 8;

interface Bounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The visible part of a scroller marked `data-menu-bounds` around `anchor` (the sidebar's
 * navigation, the viewer's comment list), while it clips. A scroller clips both ways, so its
 * sides count too.
 */
function clippingBounds(anchor: HTMLElement): Bounds | null {
  const scroller = anchor.closest<HTMLElement>("[data-menu-bounds]");
  if (!scroller || getComputedStyle(scroller).overflowY === "visible") return null;
  const box = scroller.getBoundingClientRect();
  return {
    top: Math.max(0, box.top),
    bottom: Math.min(window.innerHeight, box.bottom),
    left: Math.max(0, box.left),
    right: Math.min(window.innerWidth, box.right),
  };
}

/** Whether `node` cuts off what overflows it (it scrolls, or hides the rest). */
function clips(node: Element): boolean {
  const style = getComputedStyle(node);
  return style.overflowX !== "visible" || style.overflowY !== "visible";
}

/**
 * A popover's (a non-modal dialog's) bounds: its own box while it clips (a phone's docked pin
 * popover scrolls), else the nearest box around it that clips (the stage, a live site's frame),
 * cut to the screen; null for the screen. A menu in it may spill past its edge, over the stage,
 * as menus float over what's around them; only a modal dialog keeps its menus inside it.
 */
function popoverBounds(dialog: Element): Bounds | null {
  let node: Element | null = dialog;
  while (node && node !== document.body && !clips(node)) node = node.parentElement;
  if (!node || node === document.body) return null;
  const box = node.getBoundingClientRect();
  return {
    top: Math.max(0, box.top),
    bottom: Math.min(window.innerHeight, box.bottom),
    left: Math.max(0, box.left),
    right: Math.min(window.innerWidth, box.right),
  };
}

/**
 * What the menu must stay inside: a `data-menu-bounds` scroller in (or without) a dialog, such
 * as the replies in a pin's popover; else a modal dialog, or what clips a popover
 * (`popoverBounds`); else null, for the screen.
 */
function menuBounds(anchor: HTMLElement): Bounds | DOMRect | null {
  const dialog = anchor.closest('[role="dialog"]');
  const scroller = anchor.closest("[data-menu-bounds]");
  const clip = !dialog || (scroller && dialog.contains(scroller)) ? clippingBounds(anchor) : null;
  if (clip || !dialog) return clip;
  return dialog.getAttribute("aria-modal") === "true"
    ? dialog.getBoundingClientRect()
    : popoverBounds(dialog);
}

/**
 * The screen, for a menu on the page: clear of its edges (a notch, the home indicator) and under
 * the app layout's header, which stays put over the page. The bar at the bottom takes no room:
 * menus lie over it.
 */
function screenBounds(): Bounds {
  const safe = safeInsets();
  const header = document.querySelector("[data-app-header]")?.getBoundingClientRect().bottom ?? 0;
  return {
    top: Math.max(safe.top, header),
    bottom: window.innerHeight - safe.bottom,
    left: safe.left,
    right: window.innerWidth - safe.right,
  };
}

/** The side the menu opens on, and the height it's capped to there (null: uncapped). */
export interface MenuFit {
  side: MenuPlacement;
  maxHeight: number | null;
}

/**
 * `preferred`, unless the menu would cross the screen's (or its `menuBounds`') edge on that side and
 * fits on the other: a menu above a trigger scrolled to the top of a phone opens below it. Fitting
 * neither, it takes the side with more room (`chooseSide`) and scrolls inside itself there
 * (`cappedHeight`), rather than being cut off.
 */
export function fittingSide(
  preferred: MenuPlacement,
  anchor: HTMLElement | null,
  menu: HTMLElement | null,
): MenuFit {
  const uncapped: MenuFit = { side: preferred, maxHeight: null };
  if (!anchor || !menu) return uncapped;
  const box = anchor.getBoundingClientRect();
  // Not laid out (hidden): nothing to measure against.
  if (!box.height) return uncapped;
  const bounds = menuBounds(anchor) ?? screenBounds();
  // scrollHeight ignores the pop-in's scale and a cap left from the last opening, so this is
  // the menu's full height.
  const needed = menu.scrollHeight + GAP + EDGE;
  const room = { above: box.top - bounds.top, below: bounds.bottom - box.bottom };
  const side = chooseSide(preferred, room, needed);
  return { side, maxHeight: cappedHeight(side, room, needed, GAP + EDGE) };
}

/**
 * Lined up with the trigger's right edge, unless the menu would then cross the left edge of the
 * screen (or its `menuBounds`) and fits lined up with the
 * trigger's left edge instead.
 */
export function fittingAlign(anchor: HTMLElement | null, menu: HTMLElement | null): MenuAlign {
  if (!anchor || !menu) return "end";
  const box = anchor.getBoundingClientRect();
  if (!box.width) return "end";
  const bounds = menuBounds(anchor) ?? screenBounds();
  // offsetWidth ignores the pop-in's scale, so this is the menu's full width.
  const width = menu.offsetWidth;
  const fitsEnd = box.right - width >= bounds.left + EDGE;
  const fitsStart = box.left + width <= bounds.right - EDGE;
  return !fitsEnd && fitsStart ? "start" : "end";
}

/**
 * How far (px, rightward) the menu slides from its `align`ed edge to stay inside the screen (or
 * its `menuBounds`) when it fits lined up with neither of the trigger's edges: a wide menu from a
 * trigger mid-row, such as the reaction picker from Add on a phone.
 */
export function fittingShift(
  anchor: HTMLElement | null,
  menu: HTMLElement | null,
  align: MenuAlign,
): number {
  if (!anchor || !menu) return 0;
  const box = anchor.getBoundingClientRect();
  if (!box.width) return 0;
  const bounds = menuBounds(anchor) ?? screenBounds();
  const width = menu.offsetWidth;
  return slideInto(align === "end" ? box.right - width : box.left, width, bounds, EDGE);
}

/**
 * Scrolls the clipping `data-menu-bounds` scroller around `anchor` (a pin popover's body, the
 * comment list) just enough that the menu, open on `side`, shows whole: for a menu that fits on
 * neither side and doesn't scroll inside itself. Measured from the trigger, as the menu may
 * still be scaled for its pop-in.
 */
export function revealMenu(
  anchor: HTMLElement | null,
  menu: HTMLElement | null,
  side: MenuPlacement,
): void {
  const scroller = anchor?.closest<HTMLElement>("[data-menu-bounds]");
  if (!anchor || !menu || !scroller) return;
  const bounds = clippingBounds(anchor);
  if (!bounds) return;
  const box = anchor.getBoundingClientRect();
  const height = menu.scrollHeight;
  const top = side === "below" ? box.bottom + GAP : box.top - GAP - height;
  scroller.scrollTop += scrollToShow(top, top + height, bounds, GAP);
}
