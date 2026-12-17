import type { PinAnchor } from "@pinpoint/widget/core";

/**
 * The messages between the overlay (inside the live frame) and the app's
 * viewer (its parent), §2. The app checks what it receives with zod
 * (`apps/demo/lib/live/messages.ts`, typed against these); the overlay
 * checks what it receives by hand (`parent-messages.ts`), so the bundle
 * carries no schema library. Both sides treat every message as untrusted
 * input: the page's own scripts share the overlay's origin and can post
 * anything the overlay can.
 *
 * Coordinates are CSS px in the frame's viewport; the parent multiplies by
 * its scale (D31).
 */

/** Where a pin stands against its element (D33). */
export type AnchorState = "pending" | "attached" | "hidden" | "occluded" | "missing";

export interface Viewport {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `PinAnchor` plus a short name for the element, taken from the client's page (M6). */
export type LiveAnchor = PinAnchor & { label?: string };

/** One pin's place in the frame's viewport. */
export interface PinReport {
  id: string;
  x: number;
  y: number;
  state: AnchorState;
}

/** Keys the overlay relays from inside the frame (S3). */
export type RelayedKey = "C" | "Escape" | "H";

export type OverlayMessage =
  | { type: "ready" }
  | { type: "settled" }
  | { type: "route"; route: string }
  | { type: "navigating" }
  | { type: "pins"; pins: PinReport[] }
  /** How far the page scrolled since the last report, in CSS px (down is positive). */
  | { type: "scroll"; dy: number }
  | { type: "probe-result"; label: string; rect: Rect }
  | { type: "probe-result"; none: true }
  | { type: "pin-placed"; anchor: LiveAnchor; route: string; viewport: Viewport }
  | { type: "key"; key: RelayedKey }
  | { type: "pointerdown" }
  /** A new tab the page asked for, already on the site's real origin (M10). */
  | { type: "open"; url: string }
  /** A PNG of the frame's viewport. */
  | { type: "capture-result"; bytes: Uint8Array }
  | { type: "capture-result"; failed: true };

export type Mode = "browse" | "comment";
export type ScrollUnit = "page" | "home" | "end";
export type HistoryStep = "back" | "forward" | "reload";

/** A pin the parent wants tracked. */
export interface PinRequest {
  id: string;
  anchor: LiveAnchor;
}

export type ParentMessage =
  | { type: "mode"; mode: Mode }
  | { type: "scale"; scale: number }
  | { type: "pins"; pins: PinRequest[] }
  | { type: "probe-at"; x: number; y: number }
  | { type: "place-at"; x: number; y: number }
  /** `direction` 1 is down, -1 up; only `page` reads it. */
  | { type: "scroll"; unit: ScrollUnit; direction: 1 | -1 }
  | { type: "reveal"; id: string }
  | { type: "navigate"; route: string }
  | { type: "navigate"; step: HistoryStep }
  | { type: "capture" };

/** Caps both sides hold messages to. */
export const LIMITS = {
  /** `MAX_ROUTE_LENGTH` in apps/demo/lib/live/comment-live.ts. */
  routeLength: 2048,
  /** `MAX_SELECTOR_LENGTH` in comment-live.ts. */
  selectorLength: 1024,
  /** `MAX_LABEL_LENGTH` in comment-live.ts (M6). */
  labelLength: 120,
  /** Pins tracked at once. */
  pins: 500,
  idLength: 64,
  urlLength: 2048,
  /** The largest scale the parent may send: the frame is only ever shrunk to fit (D31). */
  maxScale: 4,
} as const;

/** A fixed origin no site has, for reading a route without trusting any real one. */
const ROUTE_BASE = "https://r.invalid";
/** C0 and C1 controls, DEL included. */
const CONTROL = /\p{Cc}/u;

/**
 * `isSafeRoute` from apps/demo/lib/live/comment-live.ts, which the app runs on
 * every route it stores or receives (B3). A copy, because the overlay can't
 * import the app's code; a test in the app checks the two agree. A route is
 * a path on the page's own origin: one leading `/` (never `//` or `/\`), no
 * backslash or control character, at most `LIMITS.routeLength`, and it reads
 * back unchanged against a fixed origin.
 */
export function isSafeRoute(route: string): boolean {
  if (route.length === 0 || route.length > LIMITS.routeLength) return false;
  if (route.charAt(0) !== "/" || route.charAt(1) === "/") return false;
  if (route.indexOf("\\") !== -1 || CONTROL.test(route)) return false;
  let url: URL;
  try {
    url = new URL(route, ROUTE_BASE);
  } catch {
    return false;
  }
  return url.origin === ROUTE_BASE && `${url.pathname}${url.search}${url.hash}` === route;
}
