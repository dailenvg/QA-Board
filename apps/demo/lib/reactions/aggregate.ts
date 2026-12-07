import { REACTION_IDS, type ReactionActor, type ReactionId, type Reactions } from "./reaction-set";

/** One actor's reaction, as a fold reads them: oldest first. */
export interface ReactionEntry {
  reaction: ReactionId;
  actor: ReactionActor;
}

/**
 * The reactions `entries` add up to, in `REACTION_IDS` order, each with its actors in the order
 * given (oldest first, as they're stored) and `mine` when the viewer (`you`) is one of them.
 * Reactions nobody gave are left out, so no reactions at all is `{}`.
 */
export function summarise(entries: Iterable<ReactionEntry>): Reactions {
  const actors = new Map<ReactionId, ReactionActor[]>();
  for (const { reaction, actor } of entries) {
    const list = actors.get(reaction);
    if (list) list.push(actor);
    else actors.set(reaction, [actor]);
  }
  const reactions: Reactions = {};
  for (const id of REACTION_IDS) {
    const list = actors.get(id);
    if (!list) continue;
    reactions[id] = { count: list.length, actors: list, mine: list.some((actor) => actor.you) };
  }
  return reactions;
}

/**
 * The actors in the order names are shown: the viewer first, then everyone else oldest first.
 * A new list: the summary's own order, which storage and export keep, is never changed.
 */
export function displayActors(summary: { actors: readonly ReactionActor[] }): ReactionActor[] {
  const you = summary.actors.filter((actor) => actor.you);
  return [...you, ...summary.actors.filter((actor) => !actor.you)];
}
