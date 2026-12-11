import type { ReactionId } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { Comment } from "@/lib/store/types";

/**
 * Sort and filter's Reactions group (D22, U17): every comment, or those someone reacted "Hmm"
 * to (the brief's "Needs thought"). One at a time; team and guests alike.
 */
export type ReactionFilter = "any" | "hmm";

/** The group's choices, in the menu's order. */
export const REACTION_FILTERS: readonly ReactionFilter[] = ["any", "hmm"];

/** W24: the default reads as "no filter", as "All priorities" and "Everyone" do. */
export const REACTION_FILTER_LABEL: Record<ReactionFilter, string> = {
  any: "All comments",
  hmm: "Needs thought",
};

/** W25: the empty list's title when the Reactions filter alone hides every comment on the tab. */
export const REACTION_FILTERED_OUT = "No comments need thought here";

type Reacted = Pick<Comment, "reactions">;

/** How many people reacted `id` on the comment itself: its replies' reactions never count (D22). */
function reactionCountOf({ reactions }: Reacted, id: ReactionId): number {
  return reactions?.[id]?.count ?? 0;
}

/** The comment's "Love it" count, which "Most loved" sorts by. */
export const loveCount = (comment: Reacted): number => reactionCountOf(comment, "love");

/** Whether a comment shows under `filter`: Needs thought wants at least one "Hmm" on it. */
export function showsReaction(comment: Reacted, filter: ReactionFilter): boolean {
  return filter === "any" || reactionCountOf(comment, "hmm") > 0;
}

/** The comments `filter` shows, in the order given; the same list when it shows all. */
export function filterByReaction<T extends Reacted>(
  comments: readonly T[],
  filter: ReactionFilter,
): readonly T[] {
  return filter === "any" ? comments : comments.filter((comment) => showsReaction(comment, filter));
}

/**
 * Whether taking `reaction` back from `target` (`on` false) leaves `comment` out of Needs thought:
 * the comment's own last "Hmm" going while `filter` wants one. A reply's reactions never count.
 */
export function hidesOnToggle(
  comment: Reacted,
  target: ReactionTarget,
  reaction: ReactionId,
  on: boolean,
  filter: ReactionFilter,
): boolean {
  if (on || reaction !== "hmm" || target.replyId !== undefined || filter !== "hmm") return false;
  return reactionCountOf(comment, "hmm") === 1;
}
