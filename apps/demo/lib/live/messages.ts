import type { OverlayMessage, ParentMessage } from "@pinpoint/live-overlay/protocol";
import { MAX_SCREENSHOT_BYTES } from "@pinpoint/widget";
import { z } from "zod";
import {
  cleanLabel,
  commentLiveSchema,
  liveAnchorSchema,
  liveRouteSchema,
  MAX_LABEL_LENGTH,
} from "./comment-live";

/**
 * The live frame's messages, as the viewer (the frame's parent) checks them
 * (§2, §4.10). A message is read only when it comes from the viewer's own
 * frame (`event.source`) on the ticket's origin (`event.origin`); then it
 * must match one of these schemas, every field within its cap. Everything
 * in it is still untrusted: the client's page shares the overlay's origin
 * and can post anything the overlay can. The overlay's side is
 * `packages/live-overlay` (its types: `@pinpoint/live-overlay/protocol`).
 * Client-safe.
 */

/** Pins the parent tracks at once, and ids it may name. */
export const MAX_LIVE_PINS = 500;
export const MAX_PIN_ID_LENGTH = 64;
/** A marker's number ("T12") and its accessible name, "Comment T12, element not found" (D14). */
export const MAX_MARKER_NUMBER_LENGTH = 8;
export const MAX_MARKER_LABEL_LENGTH = 64;
/** A new tab's address (M10). */
export const MAX_OPEN_URL_LENGTH = 2048;
/** Raw label text read before it's cleaned: room for surrogate pairs and marks that get dropped. */
const MAX_RAW_LABEL_LENGTH = MAX_LABEL_LENGTH * 4;
/** Far past any real page, but finite: a coordinate in CSS px. */
const MAX_COORDINATE = 1_000_000;

/** Why an interstitial page took the site's place (interstitial.ts; D41 collapses guests'). */
export const PROXY_ERROR_REASONS = [
  "left-site",
  "too-large",
  "timeout",
  "blocked",
  "session-expired",
  "unavailable",
  "retry",
] as const;

/** Why the overlay has no picture (`ScreenshotFailure`): only ever one of these, never words. */
export const SCREENSHOT_FAILURES = ["timeout", "blocked", "too-large", "other"] as const;

const coordinate = z.number().finite().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const size = z.number().finite().min(0).max(MAX_COORDINATE);
const captureId = z.number().finite().optional();
const pinId = z.string().min(1).max(MAX_PIN_ID_LENGTH);
const rawLabel = z.string().max(MAX_RAW_LABEL_LENGTH);
const anchor = liveAnchorSchema.extend({
  label: rawLabel.transform((text) => cleanLabel(text) || undefined).optional(),
});
const rect = z.object({ x: coordinate, y: coordinate, width: size, height: size });
const anchorState = z.enum(["pending", "attached", "hidden", "occluded", "missing"]);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const markerLook = z.object({
  id: pinId,
  number: z.string().min(1).max(MAX_MARKER_NUMBER_LENGTH),
  label: z.string().min(1).max(MAX_MARKER_LABEL_LENGTH),
  fill: color,
  ink: color,
  line: color.optional(),
  dot: color.optional(),
  lock: z.literal(true).optional(),
});

function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const message = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), ...shape });

/** What the overlay sends (`OverlayMessage`). */
export const overlayMessageSchema = z.union([
  message("ready", {}),
  message("settled", {}),
  message("route", { route: liveRouteSchema }),
  message("navigating", {}),
  message("pins", {
    pins: z
      .array(z.object({ id: pinId, x: coordinate, y: coordinate, state: anchorState }))
      .max(MAX_LIVE_PINS),
  }),
  message("pin-select", { id: pinId }),
  message("focus-missed", {}),
  message("probe-result", { label: rawLabel.transform(cleanLabel), rect }),
  message("probe-result", { none: z.literal(true) }),
  message("pin-placed", {
    anchor,
    route: liveRouteSchema,
    viewport: commentLiveSchema.shape.viewport,
  }),
  message("key", { key: z.enum(["C", "Escape", "H"]) }),
  message("pointerdown", {}),
  message("open", { url: z.string().max(MAX_OPEN_URL_LENGTH).refine(isWebUrl) }),
  message("capture-result", {
    id: captureId,
    bytes: z
      .instanceof(Uint8Array)
      .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= MAX_SCREENSHOT_BYTES),
  }),
  message("capture-result", {
    id: captureId,
    failed: z.literal(true),
    reason: z.enum(SCREENSHOT_FAILURES).optional(),
  }),
]) satisfies z.ZodType<OverlayMessage>;

/** What an interstitial page sends instead of the overlay (U14). */
export const proxyErrorSchema = message("proxy-error", { reason: z.enum(PROXY_ERROR_REASONS) });

/**
 * An interstitial's Go back, handed to the viewer, which shows the page it last showed: the
 * frame's own history may start at the interstitial. Its Open in new tab is an `open`.
 */
export const goBackSchema = message("go-back", {});

export const frameMessageSchema = z.union([overlayMessageSchema, proxyErrorSchema, goBackSchema]);
export type FrameMessage = z.infer<typeof frameMessageSchema>;

/** What the viewer sends the overlay (`ParentMessage`), checked before it goes. */
export const parentMessageSchema = z.union([
  message("mode", { mode: z.enum(["browse", "comment"]) }),
  message("scale", { scale: z.number().finite().gt(0).max(4) }),
  message("pins", {
    pins: z.array(z.object({ id: pinId, anchor: liveAnchorSchema })).max(MAX_LIVE_PINS),
  }),
  message("markers", {
    markers: z.array(markerLook).max(MAX_LIVE_PINS),
    selected: pinId.nullable(),
    expanded: pinId.nullable(),
    hidden: z.boolean(),
  }),
  message("probe-at", { x: coordinate, y: coordinate }),
  message("probe-clear", {}),
  message("place-at", { x: coordinate, y: coordinate }),
  message("scroll", {
    unit: z.enum(["page", "home", "end"]),
    direction: z.union([z.literal(1), z.literal(-1)]),
  }),
  message("reveal", { id: pinId, bottomInset: coordinate.min(0).optional() }),
  message("focus-pin", { id: pinId }),
  message("navigate", { route: liveRouteSchema }),
  message("navigate", { step: z.enum(["back", "forward", "reload"]) }),
  message("capture", { id: captureId }),
]) satisfies z.ZodType<ParentMessage>;

/**
 * The frame's message, or null when it isn't one: not from `frame` (the
 * viewer's own iframe's window), not from `ticketOrigin`, or not a message
 * the schemas take.
 */
export function readFrameMessage(
  event: Pick<MessageEvent, "data" | "origin" | "source">,
  frame: Window | null,
  ticketOrigin: string,
): FrameMessage | null {
  if (!frame || event.source !== frame || event.origin !== ticketOrigin) return null;
  const parsed = frameMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}
