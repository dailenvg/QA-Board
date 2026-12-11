import type { ReactionTarget } from "../store/actions";
import type { ReactionId } from "./reaction-set";

/** A comment's or a reply's key among reactions: `{commentId}/{replyId}` (empty for the comment). */
export const reactionTargetKey = ({ commentId, replyId }: ReactionTarget): string =>
  `${commentId}/${replyId ?? ""}`;

/**
 * One reaction on one target, `{commentId}/{replyId}/{reaction}`: what a viewer's toggles of it
 * are counted, queued and remembered by.
 */
export const reactionKey = (target: ReactionTarget, reaction: ReactionId): string =>
  `${reactionTargetKey(target)}/${reaction}`;
