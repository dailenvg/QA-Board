import type { ClientSignOff } from "@/lib/share/types";
import { shortDate } from "../ui/deletion-when";

/**
 * Who finished the review, as a guest's page says it: "You" in the browser
 * that did, the name for every other guest, and neither in a tab that met a
 * refusal before its next read brought the name (W17).
 */
export type FinishedBy =
  { who: "you"; at: number } | { who: "guest"; name: string; at: number } | { who: "unknown" };

/** Who finished the link's review, if anyone has: `ownAt` is when this browser did. */
export function finishedBy(
  signOff: ClientSignOff | null,
  ownAt: number | null,
  refused: boolean,
): FinishedBy | null {
  if (signOff) {
    return signOff.at === ownAt
      ? { who: "you", at: signOff.at }
      : { who: "guest", name: signOff.name, at: signOff.at };
  }
  return refused ? { who: "unknown" } : null;
}

/** "You finished this review on Nov 14", or with the name; the unknown form says it's finished. */
function finishedOn(by: Exclude<FinishedBy, { who: "unknown" }>, now: number): string {
  const subject = by.who === "you" ? "You" : by.name;
  return `${subject} finished this review on ${shortDate(by.at, now || by.at)}`;
}

/** Once finished: the Comment mode's reason, the phone note and the notice, like `CLOSED`'s. */
export function finishedCopy(by: FinishedBy, company: string, now: number) {
  const reopen = `You can still browse this project and read every comment, and ${company} can reopen it.`;
  if (by.who === "unknown") {
    return {
      reason: "This review is finished, so new comments can't be added.",
      note: "This review is finished. You can still read every comment.",
      notice: `This review is finished, so new comments can't be added. ${reopen}`,
    } as const;
  }
  const on = finishedOn(by, now);
  return {
    reason: `${on}, so new comments can't be added.`,
    note: `${on}. You can still read every comment.`,
    notice: `${on}, so new comments can't be added. ${reopen}`,
  } as const;
}

/** What the status line says as the review finishes, by whom (the countdown's region). */
export function finishedAnnouncement(by: FinishedBy): string {
  if (by.who === "unknown") return "This review is finished. You can still read every comment.";
  const subject = by.who === "you" ? "You" : by.name;
  return `${subject} finished the review. You can still read every comment.`;
}

/** The reviewer guide's last story while finished: who, on which day. */
export function finishedGuideLine(by: FinishedBy, now: number): string {
  if (by.who === "unknown")
    return "This review is finished. You can still browse and read every comment.";
  return `${finishedOn(by, now)}. You can still browse and read every comment.`;
}

/**
 * The Finish dialog's count sentence (D20): the comments every reviewer on
 * the link left, any status, and how many are still open.
 */
export function reviewersLeft(count: number, open: number): string {
  if (count === 0) return "Reviewers haven't left any comments yet.";
  if (count === 1) {
    return open
      ? "Reviewers left 1 comment, still open."
      : "Reviewers left 1 comment, already resolved.";
  }
  if (open === 0) return `Reviewers left ${count} comments, all resolved.`;
  if (open === count) return `Reviewers left ${count} comments, all still open.`;
  return `Reviewers left ${count} comments, ${open} still open.`;
}
