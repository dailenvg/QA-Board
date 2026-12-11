/**
 * What a reaction toggle that didn't stick says (U13, §7.7). Members get `network` (with Retry)
 * or `unavailable`; guests also get the link's own refusals.
 */
export const REACTION_ERROR = {
  /** W10: no answer, or a server error; worded by what the toggle tried. */
  network: (on: boolean) => (on ? "Couldn't add your reaction." : "Couldn't remove your reaction."),
  /** W12: a guest's link whose review window is over (403 `review-closed`). */
  closed: "The review window has closed, so you can't react now.",
  /** W13: a guest's link with comments paused (403 `comments-paused`). */
  paused: "Comments are paused, so you can't react now.",
  /** W14: a guest's link whose review is finished (403 `signed-off`). */
  signedOff: "This review is finished, so you can't react now.",
  /** W15: a guest on a resolved comment, or a reply under one (409 `locked`). */
  locked: "The team resolved this comment, so its reactions can't change now.",
  /** W16: a guest's comment or reply that's no longer on the link (404). */
  missing: (reply: boolean) =>
    reply ? "This reply is no longer on the review." : "This comment is no longer on the review.",
  /** W17: a guest's link holding as many reactions as it may (413 `share-full`). */
  full: "This review is out of space for new reactions.",
  /** W18: a guest past the reaction limit (429). Retry would only hit it again. */
  rateLimited: "You've reacted a lot in a short time. Try again in a minute.",
  /** W19: refused for any other reason. Mirrors the workspace store's own "unavailable". */
  unavailable: "Your reaction didn't save. Reload the page and try again.",
} as const;

/**
 * W20: a refusal that says nothing. A guest's link asked for its password again (401), so the
 * password screen takes the review's place; there's no toast and nothing to roll back.
 */
export const REACTION_UNSAID = "";

/** W11: the network toast's action, which sends the intended state again. */
export const REACTION_RETRY = "Retry";

/** The toast for a refused toggle: `network` for no answer or a 5xx, else `unavailable`. */
export function reactionRefusal(status: number, on: boolean): string {
  return status === 0 || status >= 500 ? REACTION_ERROR.network(on) : REACTION_ERROR.unavailable;
}

/** The refusals said as they are; any other words (a shared store's own) become `unavailable`. */
const SAID_AS_IS: ReadonlySet<string> = new Set([
  REACTION_ERROR.closed,
  REACTION_ERROR.paused,
  REACTION_ERROR.signedOff,
  REACTION_ERROR.locked,
  REACTION_ERROR.missing(false),
  REACTION_ERROR.missing(true),
  REACTION_ERROR.full,
  REACTION_ERROR.rateLimited,
  REACTION_ERROR.unavailable,
]);

/** What a refused toggle's toast says, and whether it offers Retry (only `network` does). */
export interface ReactionToast {
  message: string;
  retry: boolean;
}

/**
 * The toast for a toggle of `on` refused with `error` (U13); null for one that says nothing
 * (`REACTION_UNSAID`, W20).
 */
export function reactionToast(error: string, on: boolean): ReactionToast | null {
  if (error === REACTION_UNSAID) return null;
  if (error === REACTION_ERROR.network(on)) return { message: error, retry: true };
  return {
    message: SAID_AS_IS.has(error) ? error : REACTION_ERROR.unavailable,
    retry: false,
  };
}
