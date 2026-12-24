/**
 * What asking for a live website session can come back with, and what the
 * viewer says about it (W7, W8, W21, W24, W25, W40, W53). Client-safe: the
 * mint (lib/live-proxy/mint.ts) and the viewer share the reasons.
 */

/** Why a member's session is refused (W7), as the mint route answers. */
export const LIVE_REASONS = [
  "off",
  "unavailable",
  "unreachable",
  "private-host",
  "protected",
  "timeout",
  "too-large",
  "left-site",
] as const;

export type LiveReason = (typeof LIVE_REASONS)[number];

/** All a guest learns: try again, or not (D41). */
export type GuestLiveReason = "unavailable" | "retry";

/**
 * Why the stage isn't showing the live site, as the notice row reads it: a
 * mint refusal, an interstitial in the frame (`left-site`, `too-large`,
 * `timeout`), or `incomplete`: neither the overlay nor the frame said it had
 * loaded within the budget (D40).
 */
export type LiveNoticeReason = LiveReason | GuestLiveReason | "incomplete";

/** A session asked for: a ticket, a refusal, or no answer at all. */
export type LiveTicketOutcome =
  | { kind: "ticket"; src: string; expiresAt: number }
  | { kind: "refused"; reason: LiveReason | GuestLiveReason }
  /** `offline`: Squint wasn't reached; `rate-limited`: 429; `failed`: any other error. */
  | { kind: "failed"; failure: "offline" | "rate-limited" | "failed" };

function isLiveReason(value: unknown): value is LiveReason | GuestLiveReason {
  return value === "retry" || (LIVE_REASONS as readonly unknown[]).includes(value);
}

/** The mint route's answer (`{ src, expiresAt }` or `{ reason }`) as an outcome. */
export function ticketOutcome(body: unknown): LiveTicketOutcome {
  if (typeof body !== "object" || body === null) return { kind: "failed", failure: "failed" };
  const { src, expiresAt, reason } = body as Record<string, unknown>;
  if (typeof src === "string" && typeof expiresAt === "number" && isWebUrl(src)) {
    return { kind: "ticket", src, expiresAt };
  }
  return isLiveReason(reason) ? { kind: "refused", reason } : { kind: "failed", failure: "failed" };
}

function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Reasons worth Retry live (D39): the site may answer next time. The rest
 * last until something changes (the site, its access, the setting).
 */
const TRANSIENT: ReadonlySet<LiveNoticeReason> = new Set([
  "unreachable",
  "timeout",
  "retry",
  "incomplete",
]);

export function isTransient(reason: LiveNoticeReason): boolean {
  return TRANSIENT.has(reason);
}

/** W7 for members, W25 for guests. Null where the viewer stays silent (D39). */
const MEMBER_LINES: Record<LiveNoticeReason, string | null> = {
  off: null,
  unavailable: null,
  retry: "The live site didn't load.",
  unreachable: "Couldn't reach the live site.",
  "private-host": "Squint can't load live sites on local or private addresses.",
  protected: "The live site is behind a login.",
  timeout: "The live site took too long to respond.",
  "too-large": "This page is too large to load live.",
  "left-site": "That page is on another site, so it can't open here.",
  incomplete: "The live site didn't finish loading.",
};

/** W25: guests learn only whether to try again (D41). */
function guestLine(reason: LiveNoticeReason): string | null {
  if (reason === "off") return null;
  return isTransient(reason) ? "The live site didn't load." : "The live site can't be shown here.";
}

/** What the notice row says, and whether it offers Retry live; null for silence. */
export function liveNotice(
  reason: LiveNoticeReason,
  guest: boolean,
): { line: string; retry: boolean } | null {
  const line = guest ? guestLine(reason) : MEMBER_LINES[reason];
  return line ? { line, retry: isTransient(reason) } : null;
}

/** Copy the live stage and its bar use beyond the notice row's reasons. */
export const LIVE_COPY = {
  retry: "Retry live",
  retrying: "Retrying…",
  /** W40, at 5 s. */
  slow: "The live site is taking a while to load.",
  /** W60 (4b-2 on): the page loaded without the overlay, so pins can't show or be placed on it. */
  pinless: "Pins can't be shown or placed on this page. Switch to Snapshot to comment.",
  /** W60 while commenting is locked (a closed, paused or finished review): only to see pins. */
  pinlessLocked: "Pins can't be shown on this page. Switch to Snapshot to see them.",
  /** W36: a card put the snapshot on the stage for now. */
  backToLive: "Back to live site",
  useSnapshot: "Use snapshot",
  /** W21. */
  ended: "The connection to the live site ended. Reload to keep reviewing.",
  reload: "Reload",
  reloading: "Reloading…",
  /** W24. */
  offline: "Couldn't reach Squint to load the live site. Check your connection and try again.",
  rateLimited: "That's a lot of live site loads in a short time. Wait a minute, then try again.",
  /** W53. */
  turnedOff: "Live websites were turned off for this workspace. You're on the snapshot now.",
  /** W6, sr-only. */
  loading: "Loading the live site…",
  /** W46. */
  skip: "Skip past the live site",
  /** W13. */
  frameTitle: (project: string) => `Live preview of ${project}`,
} as const;
