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

/**
 * `reactions` with the viewer's (`actor`, marked `you`) `id` on or off: on adds them last (the
 * newest), off takes the viewer out and drops a reaction nobody's left on. The same object when
 * nothing changes, so a repeat is a no-op; never changes `reactions` itself.
 */
export function toggleIn(
  reactions: Reactions | undefined,
  id: ReactionId,
  actor: ReactionActor,
  on: boolean,
): Reactions {
  const current = reactions ?? {};
  const summary = current[id];
  if (Boolean(summary?.mine) === on) return current;
  const others = (summary?.actors ?? []).filter((entry) => !entry.you);
  const actors = on ? [...others, { ...actor, you: true as const }] : others;
  const changed = actors.length ? { count: actors.length, actors, mine: on } : undefined;
  const next: Reactions = {};
  for (const key of REACTION_IDS) {
    const entry = key === id ? changed : current[key];
    if (entry) next[key] = entry;
  }
  return next;
}

/** Who's looking: the workspace's team, or a guest on a review link. */
export type ReactionAudience = "team" | "client";

/**
 * Whether `actor`'s name carries the marker (U22, P11): the side the viewer isn't on, as
 * comments do. The team sees clients marked; guests see the team marked. Never the viewer.
 */
export function markedActor(actor: ReactionActor, audience: ReactionAudience): boolean {
  if (actor.you) return false;
  return audience === "team" ? !actor.team : actor.team === true;
}
