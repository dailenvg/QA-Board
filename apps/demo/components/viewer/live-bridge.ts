import type { ParentMessage } from "@pinpoint/live-overlay/protocol";
import { parentMessageSchema, readFrameMessage, type FrameMessage } from "@/lib/live/messages";

/**
 * The viewer's side of the live frame's messages (B3). Outbound, a message
 * goes only to the ticket's own origin (`new URL(src).origin`), never `"*"`:
 * if the frame has navigated anywhere else, the browser drops it. Inbound,
 * only the viewer's own frame on that origin is heard, and only messages the
 * schemas take (routes included, through the app's route check).
 */

/** The origin a ticket's frame is on, or null for an address that isn't one. */
export function ticketOriginOf(src: string): string | null {
  try {
    const { origin } = new URL(src);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The live domain a ticket's host is under (`t<label>.<live domain>`), with
 * no port: what new tabs must never open (`openExternal`).
 */
export function liveDomainOf(src: string): string | null {
  try {
    const { hostname } = new URL(src);
    const dot = hostname.indexOf(".");
    return dot === -1 ? null : hostname.slice(dot + 1);
  } catch {
    return null;
  }
}

/**
 * Posts `message` to the frame on `src`'s origin, once it's checked against
 * the schema. False when there's no frame, no origin, or the message isn't one.
 */
export function postToFrame(frame: Window | null, src: string, message: ParentMessage): boolean {
  const origin = ticketOriginOf(src);
  if (!frame || !origin || !parentMessageSchema.safeParse(message).success) return false;
  frame.postMessage(message, origin);
  return true;
}

/** The frame's message, when it comes from `frame` on `src`'s origin and checks out. */
export function frameMessageOf(
  event: Pick<MessageEvent, "data" | "origin" | "source">,
  frame: Window | null,
  src: string,
): FrameMessage | null {
  const origin = ticketOriginOf(src);
  return origin ? readFrameMessage(event, frame, origin) : null;
}
