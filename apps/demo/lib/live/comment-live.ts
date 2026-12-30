import type { PinAnchor } from "@pinpoint/widget";
import { z } from "zod";
import { BREAKPOINTS, type Breakpoint } from "../store/breakpoints";

/**
 * Where a pin placed on the live site sits (`Comment.live`, 069), and the
 * checks every route and anchor from the live frame goes through. The frame
 * runs the client's own page, so everything in here is untrusted input: a
 * route is only ever a path on the site's own origin, and a label is only
 * ever text. Client-safe.
 */

/**
 * The element a live pin is anchored to (`PinAnchor`: its selector, the pin's
 * offset inside it, and its place in the viewport for when the element is
 * gone), with `label`: a short name for the element, taken from the client's
 * page. Rendered as text only, never as HTML or a URL.
 */
export type LiveAnchor = PinAnchor & { label?: string };

/**
 * A comment placed on the live site. `x`/`y` on the comment are the pin's
 * place in the viewport, in % of `viewport`.
 */
export interface CommentLive {
  /** The page it was placed on: path, query and hash, on the site's own origin (`isSafeRoute`). */
  route: string;
  anchor: LiveAnchor;
  /** The frame's size in CSS px when it was placed. */
  viewport: { width: number; height: number };
  /** The width it was placed at, which is where the comment is listed. */
  breakpoint: Breakpoint;
}

export const MAX_ROUTE_LENGTH = 2048;
export const MAX_SELECTOR_LENGTH = 1024;
export const MAX_LABEL_LENGTH = 120;

/** A fixed origin no site has, for reading a route without trusting any real one. */
const ROUTE_BASE = "https://r.invalid";

/** C0 and C1 controls, DEL included. */
const CONTROL = /\p{Cc}/u;
const CONTROLS = /\p{Cc}/gu;
/** Bidi marks, embeddings, overrides and isolates: they can make a label read as something else. */
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
/** A surrogate without its pair: not text, and Postgres refuses it in jsonb. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, "g");

/**
 * Whether `text` can be stored as it is: no NUL (Postgres refuses it in jsonb)
 * and no lone surrogate.
 */
export function isStorableText(text: string): boolean {
  return !text.includes("\0") && !LONE_SURROGATE.test(text);
}

/**
 * Whether `route` is a path on the site's own origin and nothing else: one
 * leading `/` (never `//` or `/\`, which a browser reads as another host), no
 * backslash or control character anywhere, at most `MAX_ROUTE_LENGTH`, and it
 * reads back unchanged against a fixed origin, so nothing in it (`..`
 * segments, characters a URL would encode) can move it anywhere else. Every
 * stored route, and every route the overlay reports, passes this.
 */
export function isSafeRoute(route: string): boolean {
  if (route.length === 0 || route.length > MAX_ROUTE_LENGTH) return false;
  if (!route.startsWith("/") || route.startsWith("//")) return false;
  if (route.includes("\\") || CONTROL.test(route)) return false;
  let url: URL;
  try {
    url = new URL(route, ROUTE_BASE);
  } catch {
    return false;
  }
  return url.origin === ROUTE_BASE && `${url.pathname}${url.search}${url.hash}` === route;
}

/** Query keys that only say how someone arrived: campaign tags and ad click ids. */
const TRACKING_KEY = /^(utm_.*|mc_.*|gclid|fbclid)$/i;

/** A query pair's key, decoded as a form would be; as it is when it doesn't decode. */
function queryKey(pair: string): string {
  const key = pair.split("=", 1)[0] ?? "";
  try {
    return decodeURIComponent(key.replace(/\+/g, " "));
  } catch {
    return key;
  }
}

/**
 * The page a route shows, for telling routes apart (D16): its path without a
 * trailing slash, its query without tracking keys (`utm_*`, `mc_*`, `gclid`,
 * `fbclid`), and its hash only when it routes (`#/…`, `#!/…`), not when it
 * jumps to a spot on the page. Pairs keep their order and their encoding.
 * A route that isn't safe (`isSafeRoute`) comes back as it is, so it never
 * reads as a page of the site (`//evil.example/x` isn't `/x`).
 */
export function normaliseRoute(route: string): string {
  if (!isSafeRoute(route)) return route;
  const url = new URL(route, ROUTE_BASE);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const query = url.search
    .slice(1)
    .split("&")
    .filter((pair) => pair && !TRACKING_KEY.test(queryKey(pair)))
    .join("&");
  const hash = /^#!?\//.test(url.hash) ? url.hash : "";
  return `${path}${query ? `?${query}` : ""}${hash}`;
}

/** Whether two routes show the same page (`normaliseRoute`). */
export function sameRoute(a: string, b: string): boolean {
  return normaliseRoute(a) === normaliseRoute(b);
}

/**
 * A label as it's kept: lone surrogates made U+FFFD, bidi characters dropped,
 * control characters (NUL included) and runs of white space made one space,
 * trimmed, and cut to `MAX_LABEL_LENGTH` characters (never inside one). Empty
 * when nothing readable is left. Always storable (`isStorableText`).
 */
export function cleanLabel(text: string): string {
  const readable = text
    .replace(LONE_SURROGATES, "\ufffd")
    .replace(BIDI, "")
    .replace(CONTROLS, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(readable).slice(0, MAX_LABEL_LENGTH).join("").trimEnd();
}

/**
 * For a comment schema's refine: a comment on the live site sits on no
 * snapshot and no page (069's CHECK).
 */
export function liveOnItsOwn(comment: { live?: unknown; snapshotId?: string; pageId?: string }) {
  return !comment.live || (comment.snapshotId === undefined && comment.pageId === undefined);
}

const percent = z.number().finite().min(0).max(100);

export const liveRouteSchema = z.string().refine(isSafeRoute, "Not a page on the site");

export const liveAnchorSchema = z.object({
  selector: z
    .string()
    .min(1)
    .max(MAX_SELECTOR_LENGTH)
    .refine(isStorableText, "Not a selector Squint can keep"),
  xPct: percent,
  yPct: percent,
  viewportXPct: percent,
  viewportYPct: percent,
  /** Cleaned (`cleanLabel`); dropped when nothing readable is left. */
  label: z
    .string()
    .transform((text) => cleanLabel(text) || undefined)
    .optional(),
});

/**
 * The shortest viewport a live comment is stored with, in the site's CSS px: a phone held sideways
 * leaves the site a strip well under 200px. The overlay's `pin-placed` is checked by it too.
 */
const MIN_VIEWPORT_HEIGHT = 40;

export const commentLiveSchema = z.object({
  route: liveRouteSchema,
  anchor: liveAnchorSchema,
  viewport: z.object({
    width: z.number().int().min(200).max(2560),
    height: z.number().int().min(MIN_VIEWPORT_HEIGHT).max(4000),
  }),
  breakpoint: z.enum(BREAKPOINTS),
}) satisfies z.ZodType<CommentLive>;
