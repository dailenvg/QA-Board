import { summarise } from "../reactions/aggregate";
import type { ReactionActor, ReactionId, Reactions } from "../reactions/reaction-set";
import type { LinkReactionTarget } from "./types";

/**
 * Comment reactions on a review link as its guests see them: folded per comment or reply, by
 * `linkTargetKey`, with names only (and `you`, `team`), never a key. Both share stores answer
 * `ShareStore.reactions` with these.
 */

/** One reaction on a link target, as a guest may see who gave it. */
export interface LinkReactionEntry extends LinkReactionTarget {
  reaction: ReactionId;
  actor: ReactionActor;
}

/** The link's reactions, by target (`linkTargetKey`); only targets someone reacted to. */
export type LinkReactions = ReadonlyMap<string, Reactions>;

/** A target's place in `LinkReactions`. Ids never hold a `/`. */
export function linkTargetKey({ commentId, replyId }: LinkReactionTarget): string {
  return `${commentId}/${replyId ?? ""}`;
}

/** `entries` (oldest first) summed up per target, each in `REACTION_IDS` order. */
export function summariseByTarget(entries: Iterable<LinkReactionEntry>): LinkReactions {
  const byTarget = new Map<string, LinkReactionEntry[]>();
  for (const entry of entries) {
    const key = linkTargetKey(entry);
    const list = byTarget.get(key);
    if (list) list.push(entry);
    else byTarget.set(key, [entry]);
  }
  return new Map([...byTarget].map(([key, list]) => [key, summarise(list)]));
}

/** `item` with the target's reactions from `reactions`; none, no field. */
export function withLinkReactions<T extends object>(
  item: T,
  target: LinkReactionTarget,
  reactions: LinkReactions,
): T & { reactions?: Reactions } {
  const found = reactions.get(linkTargetKey(target));
  return found ? { ...item, reactions: found } : item;
}
