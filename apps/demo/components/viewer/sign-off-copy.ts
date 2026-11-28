import type { SignOff } from "@/lib/share/types";
import type { ReopenedState } from "@/lib/workspace/types";
import { shortDate } from "../ui/deletion-when";
import { openUntil } from "./review-window-summary";

/**
 * The words the team reads about a client sign-off (§6.5): the bar, the
 * Share window's row, its history and the Reopen dialog. Times are in this
 * browser's own zone; `now` is 0 before it has a clock.
 */

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "3 comments, 1 open", "3 comments, all resolved", "1 comment, resolved", "no client comments". */
export function countPhrase(comments: number, open: number): string {
  if (comments === 0) return "no client comments";
  if (comments === 1) return open ? "1 comment, 1 open" : "1 comment, resolved";
  return open === 0 ? `${comments} comments, all resolved` : `${comments} comments, ${open} open`;
}

/** "Nov 14": the day of a sign-off or a Reopen (with the year when it isn't this one). */
export function signOffDay(at: number, now: number): string {
  return shortDate(at, now || at);
}

/** The Share window row's summary: who finished on which day, and the counts. */
export function signOffSummary(signOff: SignOff, now: number): string {
  const { name, at, commentCount, openCount } = signOff;
  return `${name} finished the review on ${signOffDay(at, now)} · ${countPhrase(commentCount, openCount)}.`;
}

/** The row's summary once nothing is open, while there's history to show. */
export const NOT_FINISHED = "Not finished. Clients can finish the review from the link.";

/** A note as the bar and the row quote it. */
export const quoted = (note: string) => `“${note}”`;

/** An earlier sign-off's first line: "Ana · Nov 14 · 3 comments". */
export function historyLine(
  entry: Pick<SignOff, "name" | "at" | "commentCount">,
  now: number,
): string {
  const comments =
    entry.commentCount === 0 ? "no comments" : plural(entry.commentCount, "comment", "comments");
  return `${entry.name} · ${signOffDay(entry.at, now)} · ${comments}`;
}

/** Its second line: who reopened it and when, while they're still a member. */
export function reopenedLine(reopenedAt: number, by: string | null, now: number): string {
  const day = signOffDay(reopenedAt, now);
  return by ? `Reopened by ${by} on ${day}` : `Reopened on ${day}`;
}

/**
 * Under a sign-off made on a link that's since been revoked or replaced (D42), so a row with no
 * Reopen line doesn't read as a review still finished.
 */
export const EARLIER_LINK = "On an earlier link";

/** What Reopen will do, as the dialog says it (D22, U24). */
export function reopenDescription(name: string, closed: boolean, paused: boolean): string {
  const stays = `${name}'s sign-off stays in the history.`;
  if (closed && paused) {
    return `The review window has closed and comments are paused too. Reopening resumes comments and extends the window by the time you choose. ${stays}`;
  }
  if (closed) {
    return `The review window has closed too, so reopening extends it by the time you choose. ${stays}`;
  }
  if (paused) {
    return `Clients with the link can comment again, and paused comments resume too. ${stays}`;
  }
  return `Clients with the link can comment again. ${stays}`;
}

/**
 * What the server's answer to a Reopen says it did: resumed or not by the
 * server's word, never this tab's possibly stale copy of the pause.
 */
export function reopenSuccess(state: Pick<ReopenedState, "resumed" | "reviewEndsAt">): string {
  return reopenedMessage(state.resumed, state.reviewEndsAt);
}

/** What a Reopen came to (W15): a toast in the viewer, the row's status in the Share window. */
export function reopenedMessage(resumed: boolean, endsAt: number | null): string {
  const done = resumed ? "Review reopened and comments resumed." : "Review reopened.";
  return endsAt === null
    ? `${done} Clients can comment again.`
    : `${done} Clients can comment until ${openUntil(endsAt)}.`;
}
