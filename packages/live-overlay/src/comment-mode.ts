import type { Point } from "@pinpoint/widget/core";
import type { Outline } from "./outline";

/**
 * Comment mode inside the frame (U5). The page's own pointer, mouse, click
 * and submit handling is held back: those events are stopped in the capture
 * phase on the window, before the page sees them, and their defaults (links,
 * focus, text selection, form posts) prevented. A tap places a pin where it
 * lands: a click that came less than `TAP_SLOP_PX` from its pointerdown, on
 * screen (the parent scales the frame, `setScale`), and within `TAP_MS`. Touch events and scrolling are left alone, so the page
 * still scrolls natively. Hovering outlines the element under the pointer,
 * and the cursor is a crosshair everywhere. The overlay's own markers (`own`)
 * are left to themselves: pressing one opens its comment, as a pin does on
 * a snapshot in Comment mode.
 */

export const TAP_SLOP_PX = 10;
export const TAP_MS = 500;

/** Stopped and prevented in Comment mode. */
const HELD = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "auxclick", "dblclick"];

const CURSOR_CSS = "*,*::before,*::after{cursor:crosshair!important}";

export interface CommentMode {
  set: (on: boolean) => void;
  /** The frame's scale in the parent, so a tap's slop is measured on screen. */
  setScale: (scale: number) => void;
  isOn: () => boolean;
}

interface Press {
  x: number;
  y: number;
  at: number;
}

/** The element an event is on, as the page sees it: a marker's is its layer's host. */
function targetOf(event: Event): Element | null {
  const target = event.target;
  return target && (target as Node).nodeType === 1 ? (target as Element) : null;
}

export function createCommentMode(
  win: Window,
  outline: Outline,
  place: (element: Element, point: Point) => void,
  own: () => Element | null = () => null,
  now: () => number = () => win.performance.now(),
): CommentMode {
  const doc = win.document;
  let on = false;
  /** The last pointerdown; "cancelled" once the browser took the gesture for a scroll. */
  let press: Press | "cancelled" | null = null;
  let cursor: HTMLStyleElement | null = null;
  let scale = 1;

  const isTap = (event: MouseEvent) => {
    if (press === "cancelled") return false;
    if (!press) return true;
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y) * scale;
    return moved < TAP_SLOP_PX && now() - press.at < TAP_MS;
  };

  /** On one of the overlay's markers, which handle their own presses. */
  const onMarker = (event: Event) => {
    const layer = own();
    return layer !== null && targetOf(event) === layer;
  };

  const hold = (event: Event) => {
    if (!on || onMarker(event)) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const mouse = event as MouseEvent;
    if (event.type === "pointerdown") {
      press = { x: mouse.clientX, y: mouse.clientY, at: now() };
    }
    if (event.type !== "click") return;
    const element = targetOf(event);
    // A click with no pointer (`detail` 0: Enter on a link, `element.click()`) places nothing.
    if (element && mouse.detail > 0 && isTap(mouse)) {
      place(element, { x: mouse.clientX, y: mouse.clientY });
    }
    press = null;
  };

  const hover = (event: PointerEvent) => {
    if (!on || event.pointerType === "touch") return;
    const element = targetOf(event);
    if (!element || onMarker(event)) {
      outline.hide();
      return;
    }
    outline.follow(element);
  };

  const leave = (event: MouseEvent) => {
    if (on && event.relatedTarget === null) outline.hide();
  };

  for (const type of HELD) win.addEventListener(type, hold, { capture: true });
  win.addEventListener("submit", hold, { capture: true });
  win.addEventListener("pointercancel", () => (press = "cancelled"), { capture: true });
  win.addEventListener("pointermove", hover, { capture: true, passive: true });
  doc.addEventListener("mouseout", leave, { capture: true, passive: true });

  return {
    set(next) {
      if (next === on) return;
      on = next;
      press = null;
      if (on) {
        cursor = doc.createElement("style");
        cursor.textContent = CURSOR_CSS;
        doc.documentElement.appendChild(cursor);
      } else {
        cursor?.remove();
        cursor = null;
        outline.hide();
      }
    },
    setScale: (next) => {
      scale = next;
    },
    isOn: () => on,
  };
}
