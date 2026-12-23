import { microTransition } from "./motion";
import type { Rect } from "./protocol";

/**
 * The outline Comment mode draws around the element under the pointer or
 * the keyboard crosshair (U5): a 2 px brand ring with a 2 px white halo,
 * counter-scaled so it reads 2 px in the parent's scaled frame. It lives in
 * a closed shadow root on a host that takes no pointer events, so the site's
 * CSS can't reach it and hit testing (`elementFromPoint`) looks straight
 * through it. The host is made on first use and put back if the page
 * removes it. It follows the element it outlines (`follow`): a scroll, the
 * page's or any of its scrollers', moves it on the next frame, and an element
 * taken out of the page takes the outline with it.
 */

/** `--brand` in apps/demo/app/globals.css. */
const BRAND = "#0c54cc";
const HOST_TAG = "squint-live-overlay";
const HOST_STYLE = [
  "all:initial",
  "position:fixed",
  "top:0",
  "left:0",
  "width:0",
  "height:0",
  "overflow:visible",
  "pointer-events:none",
  "z-index:2147483647",
]
  .map((rule) => `${rule}!important`)
  .join(";");

export interface Outline {
  /** Outlines `element`, and keeps it outlined where it is as the page scrolls. */
  follow: (element: Element) => void;
  hide: () => void;
  setScale: (scale: number) => void;
  /** The host element, for leaving it out of captures; null until first used. */
  host: () => Element | null;
}

export function createOutline(win: Window): Outline {
  const doc = win.document;
  let host: HTMLElement | null = null;
  let ring: HTMLElement | null = null;
  let scale = 1;
  let visible = false;
  /** The element outlined now; null while hidden. */
  let followed: Element | null = null;
  let frame: number | null = null;

  const ensure = (): HTMLElement => {
    if (host && ring) {
      if (!host.isConnected) doc.documentElement.appendChild(host);
      return ring;
    }
    host = doc.createElement(HOST_TAG);
    host.setAttribute("style", HOST_STYLE);
    host.setAttribute("aria-hidden", "true");
    const root = host.attachShadow({ mode: "closed" });
    ring = doc.createElement("div");
    ring.setAttribute(
      "style",
      [
        "position:fixed",
        "left:0",
        "top:0",
        "box-sizing:border-box",
        "pointer-events:none",
        "opacity:0",
      ].join(";"),
    );
    root.appendChild(ring);
    doc.documentElement.appendChild(host);
    return ring;
  };

  /**
   * The rect, kept far enough inside the viewport for the ring and halo to show: an element as
   * wide or tall as the page (a section, the body's wrapper) would otherwise be outlined off
   * screen, and the crosshair would seem to outline nothing.
   */
  const onScreen = (rect: Rect, pad: number): Rect => {
    const left = Math.max(rect.x, pad);
    const top = Math.max(rect.y, pad);
    const right = Math.min(rect.x + rect.width, win.innerWidth - pad);
    const bottom = Math.min(rect.y + rect.height, win.innerHeight - pad);
    if (right <= left || bottom <= top) return rect;
    return { x: left, y: top, width: right - left, height: bottom - top };
  };

  /** Fades in where it's going, then glides from element to element. */
  const paint = (element: HTMLElement, rect: Rect) => {
    const line = 2 / scale;
    const shown = onScreen(rect, line * 2);
    element.style.transition = microTransition(
      win,
      visible ? ["transform", "opacity"] : ["opacity"],
    );
    visible = true;
    element.style.width = `${shown.width}px`;
    element.style.height = `${shown.height}px`;
    element.style.borderRadius = `${line * 2}px`;
    element.style.boxShadow = `0 0 0 ${line}px ${BRAND},0 0 0 ${line * 2}px #fff`;
    element.style.transform = `translate(${shown.x}px,${shown.y}px)`;
    element.style.opacity = "1";
  };

  const hide = () => {
    followed = null;
    visible = false;
    if (ring) ring.style.opacity = "0";
  };

  const repaint = () => {
    frame = null;
    if (!followed) return;
    if (!followed.isConnected) {
      hide();
      return;
    }
    const box = followed.getBoundingClientRect();
    paint(ensure(), { x: box.left, y: box.top, width: box.width, height: box.height });
  };

  // Capturing, so a scroll inside any of the page's scrollers counts too.
  win.addEventListener(
    "scroll",
    () => {
      if (followed && frame === null) frame = win.requestAnimationFrame(repaint);
    },
    { capture: true, passive: true },
  );

  return {
    follow: (element) => {
      followed = element;
      repaint();
    },
    hide,
    setScale: (next) => {
      scale = next;
    },
    host: () => host,
  };
}
