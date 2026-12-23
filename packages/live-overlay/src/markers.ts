import { OVERLAY_MOTION, prefersReducedMotion } from "./motion";
import { PIN_TOKENS } from "./pin-tokens";
import type { Post } from "./post";
import type { MarkerLook, ParentMessage, PinReport } from "./protocol";
import { nativeAccessor, nativeMethod, type Native } from "./shim/lock";

/**
 * The pins' markers, drawn in the page on their elements (D14's fallback).
 * Drawn by the parent over the frame, pins trailed a fast scroll by a frame
 * or two; here they are buttons the page's own scroll carries with no lag
 * (a scroller inside the page still leaves them a frame behind). They sit
 * in document coordinates in a closed shadow root, on a host that takes no pointer
 * events (only the markers do), so the site's CSS can't reach them. Each is
 * counter-scaled to 32 px on screen (S6) however far the parent scales the
 * frame; in Comment mode its hit area grows to 44 px around it, as a pin's
 * does over a snapshot. Attached pins are drawn, covered ones dashed; hidden, missing and
 * pending ones aren't, but a selected missing one shows a dashed ghost where
 * it was placed in the viewport. Markers that come in together stagger in,
 * fade out as they go, and Hide pins fades the lot (U36); reduced motion
 * shows and hides them at once. A click, Enter or Space posts
 * `pin-select {id}`; the parent opens the popover, and `focus-pin {id}`
 * brings focus back when it closes from the keyboard (`focus-missed` when it
 * can't, so the parent puts it on its own UI rather than leave it on the frame). Labels and numbers
 * are only ever set as text.
 */

/** A marker and its hit area on screen, in px (S6, Browse). */
export const MARKER_SIZE = 32;
/** A marker's hit area on screen in Comment mode, in px (S6): the marker drawn stays 32. */
export const COMMENT_HIT_SIZE = 44;
const HOST_TAG = "squint-live-pins";
const HOST_STYLE = [
  "all:initial",
  "position:absolute",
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
const SVG = "http://www.w3.org/2000/svg";

type MarkersMessage = Extract<ParentMessage, { type: "markers" }>;
type View = Omit<MarkersMessage, "type" | "markers">;

interface Marker {
  look: MarkerLook;
  button: HTMLButtonElement;
  number: HTMLSpanElement;
  dot: HTMLSpanElement | null;
  lock: HTMLSpanElement | null;
  shown: boolean;
  /** Hides it once its fade out is done. */
  leaving: number | null;
}

export interface Markers {
  set: (message: MarkersMessage) => void;
  /** The tracker's latest report: where each pin is, and its state. */
  place: (reports: PinReport[]) => void;
  setScale: (scale: number) => void;
  /** Comment mode on or off: the markers' hit area grows to `COMMENT_HIT_SIZE` while it's on. */
  setMode: (comment: boolean) => void;
  /**
   * Focus on a shown marker (its popover closed from the keyboard, or an edge pill revealed it).
   * False when it didn't take it: no such marker, not shown, or Hide pins.
   */
  focus: (id: string) => boolean;
  /** The layer's host, for the covered check to look past. */
  host: () => Element;
}

/** The markers' host, its layer, and the natives they're put in place with. */
interface Layer {
  host: HTMLElement;
  layer: HTMLElement;
  /** Puts the host in the page: the first time there are markers, and again if the page took it out. */
  attach: () => void;
  /** Puts `child` in `parent` before `before`, or at the end. */
  insert: (parent: Node, child: Node, before: Node | null) => void;
  /** The marker with focus, if one has it. */
  active: () => Element | null;
}

/**
 * The markers' stylesheet: `.l` the layer (`.h` hidden, `.c` Comment mode), `.v` shown,
 * `.s` selected, `.d` dashed, `.g` ghost.
 */
function stylesheet(): string {
  const { band, halo, highlight, focus } = PIN_TOKENS;
  const ease = `cubic-bezier(${OVERLAY_MOTION.easeOut.join(",")})`;
  const fade = `opacity ${OVERLAY_MOTION.microMs}ms ${ease}`;
  const lift = "0 10px 30px -10px rgb(0 0 0/.4)";
  const line = "inset 0 0 0 1.5px var(--line,transparent)";
  return [
    `.l{position:absolute;left:0;top:0;transition:${fade},visibility 0s}`,
    `.l.h{opacity:0;visibility:hidden;transition:${fade},visibility 0s ${OVERLAY_MOTION.microMs}ms}`,
    `button{all:initial;position:absolute;box-sizing:border-box;width:${MARKER_SIZE}px;height:${MARKER_SIZE}px;` +
      `display:grid;place-items:center;visibility:inherit;cursor:pointer;pointer-events:auto;transform-origin:0 100%;` +
      `border-radius:16px 16px 16px 4px;background:var(--fill);color:var(--ink);` +
      `font:700 12px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;` +
      `box-shadow:${line},0 0 0 2px ${halo},${lift};opacity:0;transition:${fade},scale ${OVERLAY_MOTION.microMs}ms ${ease}}`,
    "button.v{opacity:1}",
    `.l.c button::before{content:"";position:absolute;inset:${(MARKER_SIZE - COMMENT_HIT_SIZE) / 2}px}`,
    "button.x{display:none}",
    `button.s{scale:1.15;outline:3px solid ${highlight};outline-offset:2px;box-shadow:${line},0 0 0 2px ${halo},0 0 0 7px ${band},${lift}}`,
    // Grown on hover only where there's real hover, as the app's pins (a tap would leave it
    // grown on touch); a press gives a little either way (`press.whileTap`).
    "@media (hover:hover){button:hover{scale:1.08}button.s:hover{scale:1.18}}",
    "button:active,button.s:active{scale:.97}",
    `button:focus-visible{outline:2px solid ${focus};outline-offset:2px;box-shadow:${line},0 0 0 2px ${halo},0 0 0 6px ${halo},${lift}}`,
    `button.d{border:2px dashed ${band}}`,
    "button.g{position:fixed}",
    `.dot,.lock{position:absolute;border-radius:9999px;box-shadow:0 0 0 2px ${halo}}`,
    ".dot{top:-4px;right:-4px;width:10px;height:10px;background:var(--dot)}",
    `.lock{right:-6px;bottom:-6px;width:16px;height:16px;display:grid;place-items:center;background:${band}}`,
    "@media (prefers-reduced-motion:reduce){.l,.l.h,button{transition:none}button,button:hover,button.s,button.s:hover,button:active,button.s:active{scale:none}}",
  ].join("");
}

/** An SVG element of `tag` with `attributes`. */
function svgElement(doc: Document, tag: string, attributes: Record<string, string>): SVGElement {
  const element = doc.createElementNS(SVG, tag);
  for (const name of Object.keys(attributes)) {
    element.setAttribute(name, attributes[name] as string);
  }
  return element;
}

/** The lock of a team-only pin (U6): a shackle over a body, in the halo's white. */
function lockIcon(doc: Document): SVGElement {
  const svg = svgElement(doc, "svg", { viewBox: "0 0 12 12", width: "10", height: "10" });
  svg.append(
    svgElement(doc, "path", {
      d: "M4 5.5V4a2 2 0 0 1 4 0v1.5",
      fill: "none",
      stroke: PIN_TOKENS.halo,
      "stroke-width": "1.4",
    }),
    svgElement(doc, "rect", {
      x: "2.5",
      y: "5.5",
      width: "7",
      height: "5",
      rx: "1",
      fill: PIN_TOKENS.halo,
    }),
  );
  return svg;
}

/** The marker's corner piece (`className`), made, kept or taken away as `wanted` says. */
function corner(
  doc: Document,
  button: HTMLButtonElement,
  current: HTMLSpanElement | null,
  className: string,
  wanted: boolean,
): HTMLSpanElement | null {
  if (!wanted) {
    current?.remove();
    return null;
  }
  if (current) return current;
  const piece = doc.createElement("span");
  piece.className = className;
  piece.setAttribute("aria-hidden", "true");
  if (className === "lock") piece.append(lockIcon(doc));
  button.append(piece);
  return piece;
}

/**
 * The markers' host and its closed root, made as the overlay starts, before any of the page's
 * scripts run, with the natives that put the root, the host and each marker in place kept from
 * then: a page script that later patches `attachShadow`, `appendChild` or `insertBefore` never
 * gets the root or sees a marker go in. The root is held only here. The host stays out of the
 * page until the first markers. Every other call on a marker (its attributes, classes and
 * styles) still goes through the page's prototypes, which a page script could patch to reach
 * it, and from a marker its root too, by `getRootNode()`. So the closed root keeps out the site's
 * CSS and its DOM queries, not a hostile page: lock.ts says why nothing in here is a hard
 * boundary. That's why the markers carry only what they draw and a short name (`markerName`).
 */
function createLayer(win: Window & typeof globalThis): Layer {
  const doc = win.document;
  const insertBefore = nativeMethod(win.Node.prototype, "insertBefore") as Native;
  const isConnected = nativeAccessor(win.Node.prototype, "isConnected").get as Native;
  const insert = (parent: Node, child: Node, before: Node | null) => {
    insertBefore.call(parent, child, before);
  };
  const host = doc.createElement(HOST_TAG);
  host.setAttribute("style", HOST_STYLE);
  const root = host.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = stylesheet();
  const layer = doc.createElement("div");
  layer.className = "l";
  insert(root, style, null);
  insert(root, layer, null);
  return {
    host,
    layer,
    insert,
    attach: () => {
      if (!isConnected.call(host)) insert(doc.documentElement, host, null);
    },
    active: () => root.activeElement,
  };
}

/** Call as the overlay starts, so the layer is made before the page's scripts run (`createLayer`). */
export function createMarkers(win: Window & typeof globalThis, post: Post): Markers {
  const doc = win.document;
  const { host, layer, attach, insert, active } = createLayer(win);
  const markers = new Map<string, Marker>();
  let reports = new Map<string, PinReport>();
  let view: View = { selected: null, expanded: null, hidden: false };
  let scale = 1;

  const make = (look: MarkerLook): Marker => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "x";
    button.setAttribute("aria-haspopup", "dialog");
    button.dataset.pinId = look.id;
    const number = doc.createElement("span");
    number.setAttribute("aria-hidden", "true");
    button.append(number);
    // The page's own handlers never hear a marker's clicks.
    const keep = (event: Event) => event.stopPropagation();
    button.addEventListener("pointerdown", keep);
    button.addEventListener("mousedown", keep);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      // An open popover closed as this click left the parent, so the click only closes it.
      if (view.expanded !== look.id) post({ type: "pin-select", id: look.id });
    });
    return { look, button, number, dot: null, lock: null, shown: false, leaving: null };
  };

  const dress = (marker: Marker, look: MarkerLook) => {
    const { button } = marker;
    marker.look = look;
    button.setAttribute("aria-label", look.label);
    marker.number.textContent = look.number;
    marker.dot = corner(doc, button, marker.dot, "dot", Boolean(look.dot));
    marker.lock = corner(doc, button, marker.lock, "lock", look.lock === true);
    if (look.dot) button.style.setProperty("--dot", look.dot);
  };

  const show = (marker: Marker, delay: number) => {
    if (marker.leaving !== null) win.clearTimeout(marker.leaving);
    marker.leaving = null;
    marker.shown = true;
    const { button } = marker;
    if (button.classList.contains("v")) return;
    button.classList.remove("x");
    button.style.transitionDelay = delay ? `${delay}ms,0ms` : "";
    // A style read between display and opacity, so the fade runs.
    void button.offsetWidth;
    button.classList.add("v");
    if (delay) {
      win.setTimeout(() => {
        button.style.transitionDelay = "";
      }, delay + OVERLAY_MOTION.microMs);
    }
  };

  const hide = (marker: Marker, reduce: boolean) => {
    if (!marker.shown) return;
    marker.shown = false;
    marker.button.classList.remove("v");
    const gone = () => {
      marker.leaving = null;
      marker.button.classList.add("x");
    };
    if (reduce) gone();
    else marker.leaving = win.setTimeout(gone, OVERLAY_MOTION.microMs);
  };

  /** Puts a shown marker's tip on its pin's point, in the page or, for a ghost, the viewport. */
  const put = (marker: Marker, report: PinReport, ghost: boolean, origin: DOMRect) => {
    const { button, look } = marker;
    const left = ghost ? report.x : report.x - origin.left;
    const top = (ghost ? report.y : report.y - origin.top) - MARKER_SIZE;
    button.style.left = `${left}px`;
    button.style.top = `${top}px`;
    button.style.transform = `scale(${1 / scale})`;
    button.style.setProperty("--fill", ghost ? PIN_TOKENS.ghostFill : look.fill);
    button.style.setProperty("--ink", ghost ? PIN_TOKENS.ghostInk : look.ink);
    if (look.line && !ghost) button.style.setProperty("--line", look.line);
    else button.style.removeProperty("--line");
    button.classList.toggle("g", ghost);
    button.classList.toggle("d", ghost || report.state === "occluded");
    button.classList.toggle("s", view.selected === look.id);
    button.dataset.look = ghost ? "ghost" : report.state === "occluded" ? "covered" : "";
    button.setAttribute("aria-expanded", String(view.expanded === look.id));
  };

  const render = () => {
    if (markers.size === 0) return;
    attach();
    layer.classList.toggle("h", view.hidden);
    const origin = host.getBoundingClientRect();
    const reduce = prefersReducedMotion(win);
    let entering = 0;
    for (const marker of markers.values()) {
      const report = reports.get(marker.look.id);
      const drawn = report?.state === "attached" || report?.state === "occluded";
      const ghost = report?.state === "missing" && view.selected === marker.look.id;
      if (!report || !(drawn || ghost)) {
        hide(marker, reduce);
        continue;
      }
      put(marker, report, ghost, origin);
      if (!marker.shown) {
        show(marker, reduce ? 0 : entering * OVERLAY_MOTION.staggerMs);
        entering += 1;
      }
    }
  };

  const set = ({ markers: looks, ...next }: MarkersMessage) => {
    view = next;
    const wanted = new Set(looks.map((look) => look.id));
    for (const [id, marker] of markers) {
      if (wanted.has(id)) continue;
      if (marker.leaving !== null) win.clearTimeout(marker.leaving);
      marker.button.remove();
      markers.delete(id);
    }
    // In the pins' order, which is the markers' Tab order, after the page's own content.
    looks.forEach((look, index) => {
      const marker = markers.get(look.id) ?? make(look);
      markers.set(look.id, marker);
      dress(marker, look);
      if (layer.children[index] !== marker.button) {
        insert(layer, marker.button, layer.children[index] ?? null);
      }
    });
    render();
  };

  return {
    set,
    place: (next) => {
      reports = new Map(next.map((report) => [report.id, report]));
      render();
    },
    setScale: (next) => {
      scale = next;
      render();
    },
    setMode: (comment) => {
      layer.classList.toggle("c", comment);
    },
    focus: (id) => {
      const marker = markers.get(id);
      if (!marker?.shown || view.hidden) return false;
      marker.button.focus({ preventScroll: true });
      return active() === marker.button;
    },
    host: () => host,
  };
}
