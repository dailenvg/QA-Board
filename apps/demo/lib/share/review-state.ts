import { reviewClosed } from "./review-window";

/**
 * Whether a review link takes client comments now, and if not, why: the one
 * place that decides it. The server's write checks, invitations, the guest's
 * page and the Share window all read it. Guests learn the reason, never who
 * paused or when.
 */
export type Closure = "open" | "closed" | "comments-paused" | "signed-off";

/** A link's review state, as `closure` reads it. */
export interface ReviewState {
  /** When the review window ends, Extend included (`effectiveDeadline`); null: never. */
  reviewEndsAt: number | null;
  /** The team has paused comments (058). */
  commentsPaused: boolean;
  /** A guest has finished the review (client sign-off), until the team reopens it. Nothing sets it yet. */
  signedOff?: boolean;
}

/**
 * The link's closure at `now`, by precedence: finished, then paused, then a
 * window that has ended. Pausing is independent of the window, so a paused
 * link stays paused whatever an Extend does.
 */
export function closure(
  { reviewEndsAt, commentsPaused, signedOff = false }: ReviewState,
  now: number,
): Closure {
  if (signedOff) return "signed-off";
  if (commentsPaused) return "comments-paused";
  return reviewClosed(reviewEndsAt, now) ? "closed" : "open";
}

/** The error a guest's refused write answers (403) for each closure. */
export const CLOSURE_ERRORS = {
  closed: "review-closed",
  "comments-paused": "comments-paused",
  "signed-off": "signed-off",
} as const satisfies Record<Exclude<Closure, "open">, string>;
