import { normaliseRoute } from "../live/comment-live";
import { emitSquiggy, type SquiggyEvent } from "./events";

/** What this visit has already told Squiggy about the live site, by key. */
const told = new Set<string>();

/** Emits `event` the first time this visit sees `key`; true when it did. */
function emitOnce(key: string, event: SquiggyEvent): boolean {
  if (told.has(key)) return false;
  told.add(key);
  emitSquiggy(event);
  return true;
}

/**
 * A fallback from the live site the viewer can see (a notice line, or the toast saying live
 * websites were turned off): Squiggy thinks, once per visit per `reason` (D28).
 */
export function liveFallbackSignal(reason: string): boolean {
  return emitOnce(`live-fallback:${reason}`, { type: "live-fallback" });
}

/**
 * A live pin whose element is gone (missing; never one that's only hidden or covered): Squiggy
 * searches, once per visit per page of the project or guest link (`session`, D28), however the
 * route was written.
 */
export function livePinsLostSignal(session: string, route: string): boolean {
  return emitOnce(`live-pins-lost:${session}:${normaliseRoute(route)}`, {
    type: "live-pins-lost",
  });
}

/** Tests only: a new visit, with nothing told yet. */
export function forgetLiveSignals(): void {
  told.clear();
}
