import { timeLeft, type TimeLeft } from "@/lib/share/review-window";
import type { ClientBrand, FolderClientEntry } from "@/lib/share/types";
import { invitedToReview } from "./invitation-copy";

/** A folder link's guest page (4b-4 §8.8): its words, and the ones its tiles and states build. */
export const FOLDER_COPY = {
  loading: "Loading projects…",
  emptyTitle: "No projects here yet",
  emptyBody: (company: string) =>
    `${company} hasn't added any projects to this link yet. Check back later.`,
  refreshFailed: "Couldn't refresh the list, so it may be out of date.",
  loadFailedTitle: "The projects didn't load",
  loadFailedBody: "Check your connection and try again.",
  tryAgain: "Try again",
  /** The way back from a project to the list, and its full name (W17). */
  allProjects: "All projects",
  backLabel: (folder: string) => `Back to all projects in ${folder}`,
  closed: "Review closed",
  paused: "Comments paused",
  password: "Password needed",
  finishedBy: (name: string) => `Finished by ${name}`,
} as const;

/** The invitation under the folder's name: who invites whom, and how to start (W18). */
export function folderInvitation(brand: ClientBrand, client: string | null): string {
  const company = brand.custom ? brand.name : null;
  return `${invitedToReview(company, "these projects", client)}. Open one to leave feedback.`;
}

/** The summary chip under the folder's name. */
export function projectCount(count: number): string {
  return count === 1 ? "1 project" : `${count} projects`;
}

/** A tile's comment counts: as shown, joined by " · ", and as read out, by ", ". */
export function commentCounts({ comments, open }: { comments: number; open: number }) {
  if (comments === 0) return { shown: "No comments yet", spoken: "No comments yet" };
  const total = comments === 1 ? "1 comment" : `${comments} comments`;
  const state = open > 0 ? `${open} open` : comments === 1 ? "resolved" : "all resolved";
  return { shown: `${total} · ${state}`, spoken: `${total}, ${state}` };
}

/**
 * What a tile's state chip says (W16, U34): the time left while its review is open with a
 * deadline (the last day in the danger tone), else why it's not taking comments, or that its
 * own password is needed. Null while it's open with no deadline, as the countdown shows none.
 */
export type EntryChip =
  | { kind: "open"; left: TimeLeft; lastDay: boolean }
  | { kind: "closed" | "paused" | "finished" | "password"; label: string };

/**
 * What a chip reads of a project on a folder link: a guest's tile, or the team's row for it,
 * which sees the same chip (U29).
 */
export type EntryState =
  | { locked: true }
  | Pick<
      Extract<FolderClientEntry, { locked: false }>,
      "locked" | "closure" | "reviewEndsAt" | "signOff"
    >;

export function entryChip(entry: EntryState, now: number): EntryChip | null {
  if (entry.locked) return { kind: "password", label: FOLDER_COPY.password };
  if (entry.closure === "signed-off" && entry.signOff) {
    return { kind: "finished", label: FOLDER_COPY.finishedBy(entry.signOff.name) };
  }
  if (entry.closure === "comments-paused") return { kind: "paused", label: FOLDER_COPY.paused };
  const left = entry.reviewEndsAt === null ? null : timeLeft(entry.reviewEndsAt, now);
  if (entry.closure === "closed" || (entry.reviewEndsAt !== null && !left)) {
    return { kind: "closed", label: FOLDER_COPY.closed };
  }
  return left ? { kind: "open", left, lastDay: left.days === 0 } : null;
}
