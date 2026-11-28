import { spokenTimeLeft, timeLeft } from "@/lib/share/review-window";

/** "Sun, Nov 15 · 4:30 PM", in the owner's own time zone. */
const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });
const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

export function openUntil(endsAt: number): string {
  return `${DAY.format(endsAt)} · ${TIME.format(endsAt)}`;
}

/** What a link's Review window row reads its summary from. */
export interface WindowSummaryState {
  /** The server's deadline, an Extend included; null for no limit. */
  endsAt: number | null;
  /** An Extend set that deadline: it no longer counts from the link's creation. */
  extended: boolean;
  /** The team has paused comments, whatever the window says. */
  paused: boolean;
}

const CLOSED =
  "Review window closed. Clients can still read comments but can't add new ones. Extend it to reopen, or choose No limit.";

/** When the window ends, without what that means for clients: "Open until …", "No time limit." */
function datePart(endsAt: number | null, extended: boolean, now: number): string {
  if (endsAt === null) return "No time limit.";
  if (!timeLeft(endsAt, now)) return "Review window closed.";
  return `${extended ? "Extended" : "Open"} until ${openUntil(endsAt)}.`;
}

/**
 * What a link's review window means now, by the server's deadline (the window
 * starts when the link is created, or ends where an Extend moved it): when it
 * closes and how long is left, no limit, or closed and how to reopen it.
 * While comments are paused, only the date, and that they stay paused: the
 * time left isn't time clients can comment in.
 */
export function reviewWindowSummary(
  { endsAt, extended, paused }: WindowSummaryState,
  now: number,
): string {
  if (paused) {
    return `${datePart(endsAt, extended, now)} Comments stay paused until you resume them.`;
  }
  if (endsAt === null) return "No time limit. Clients can comment until you revoke the link.";
  const left = timeLeft(endsAt, now);
  if (!left) return CLOSED;
  return `${datePart(endsAt, extended, now)} Clients can comment for ${spokenTimeLeft(left)} more.`;
}

/** What the row says for a moment after an Extend, by whether comments are still paused. */
export function extendedStatus(endsAt: number, paused: boolean): string {
  const extended = `Extended to ${openUntil(endsAt)}`;
  return paused ? `${extended}. Comments are still paused.` : extended;
}

/**
 * Why choosing `choice` asks first while the link is extended to `extendedUntil`
 * (D37): the window then counts from the link's creation again.
 */
export function replaceExtensionNote(choice: string, extendedUntil: number): string {
  return `Choosing ${choice} replaces the extension to ${openUntil(extendedUntil)}, and Undo won't bring it back.`;
}

/** The sentence "Close the review now?" adds while the link is extended. */
export function closesExtensionNote(extendedUntil: number): string {
  return `It also replaces the extension to ${openUntil(extendedUntil)}, and Undo won't bring it back.`;
}

/** The Pause row's summary: what clients can do now, and since when comments are paused. */
export function pauseSummary(pausedAt: number | undefined): string {
  return pausedAt === undefined
    ? "Clients can comment and reply."
    : `Paused since ${openUntil(pausedAt)}. Clients can read but can't comment or reply.`;
}
