import { isSafeRoute, type HistoryStep } from "./protocol";

/**
 * The parent's `navigate` (B3, D45). A route goes through the app's route
 * check again, then is resolved against the frame's own origin and followed
 * only if it stays there: `//evil.example/x`, `/\evil`, a full URL and
 * `javascript:` never leave the ticket host, whatever the message says.
 */

/** What navigating needs of `window`; a parameter so tests can stand in for it. */
export interface Navigator {
  location: Pick<Location, "origin" | "assign" | "reload">;
  history: Pick<History, "back" | "forward">;
}

/** Follows a route on this origin; false (and nothing happens) when it isn't one. */
export function navigateToRoute(target: Navigator, route: string): boolean {
  if (!isSafeRoute(route)) return false;
  let url: URL;
  try {
    url = new URL(route, target.location.origin);
  } catch {
    return false;
  }
  if (url.origin !== target.location.origin) return false;
  target.location.assign(url.href);
  return true;
}

export function stepHistory(target: Navigator, step: HistoryStep): void {
  if (step === "back") target.history.back();
  else if (step === "forward") target.history.forward();
  else target.location.reload();
}
