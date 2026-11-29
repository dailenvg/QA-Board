import type { SyncPhase } from "@/lib/share-client/owner-sync";
import { closure } from "@/lib/share/review-state";
import type { ProjectShare } from "@/lib/store/types";

export interface ShareButtonState {
  /** The project has a link that still works: the button shows its dot. */
  linked: boolean;
  /**
   * That link doesn't take comments now: a client finished the review, comments are paused, or
   * its review window closed (by the server's deadline).
   */
  closed: boolean;
  /** The button's accessible name. */
  label: string;
  /** Its tooltip: what the dot doesn't say (paused, closed, password), if anything. */
  title: string | undefined;
}

/** Why a link doesn't take comments, as the button's name says it. */
const NOT_TAKING = {
  "comments-paused": "comments paused",
  closed: "review window closed",
  "signed-off": "review finished",
} as const;

/**
 * What the Share button says about the project's link. A link the server no
 * longer has (`gone`: revoked elsewhere, or deleted) reads as no link at all.
 * `now` is 0 before the browser has a clock: never closed then (a pause
 * needs no clock). A password shows in the name and tooltip only; the dot
 * stays the link's.
 */
export function shareButtonState(
  share: ProjectShare | undefined,
  phase: SyncPhase,
  now: number,
): ShareButtonState {
  if (!share || phase === "gone") {
    return { linked: false, closed: false, label: "Share", title: undefined };
  }
  const state = closure(
    {
      reviewEndsAt: now ? share.reviewEndsAt : null,
      commentsPaused: share.commentsPausedAt !== undefined,
      signedOff: share.signOff !== undefined,
    },
    now,
  );
  const notes = [
    state === "open" ? null : NOT_TAKING[state],
    share.passwordSetAt === undefined ? null : "password protected",
  ].filter((note): note is string => note !== null);
  const label = ["Share, link is on", ...notes].join(", ");
  const title = notes.length
    ? notes.join(", ").replace(/^./, (first) => first.toUpperCase())
    : undefined;
  return { linked: true, closed: state !== "open", label, title };
}
