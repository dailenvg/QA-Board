import { microTransition } from "./motion";
import type { Rect } from "./protocol";

/**
 * The outline Comment mode draws around the element under the pointer or
 * the keyboard crosshair (U5): a 2 px brand ring with a 2 px white halo,
 * counter-scaled so it reads 2 px in the parent's scaled frame. It lives in
 * a closed shadow root on a host that takes no pointer events, so the site's
 * CSS can't reach it and hit testing (`elementFromPoint`) looks straight
 * through it. The host is made on first use and put back if the page
 * removes it.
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
  show: (rect: Rect) => void;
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

  /** Fades in where it's going, then glides from element to element. */
  const paint = (element: HTMLElement, rect: Rect) => {
    const line = 2 / scale;
    element.style.transition = microTransition(
      win,
      visible ? ["transform", "opacity"] : ["opacity"],
    );
    visible = true;
    element.style.width = `${rect.width}px`;
    element.style.height = `${rect.height}px`;
    element.style.borderRadius = `${line * 2}px`;
    element.style.boxShadow = `0 0 0 ${line}px ${BRAND},0 0 0 ${line * 2}px #fff`;
    element.style.transform = `translate(${rect.x}px,${rect.y}px)`;
    element.style.opacity = "1";
  };

  return {
    show: (rect) => paint(ensure(), rect),
    hide: () => {
      visible = false;
      if (ring) ring.style.opacity = "0";
    },
    setScale: (next) => {
      scale = next;
    },
    host: () => host,
  };
}
