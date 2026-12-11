import { mostCommonReaction } from "../reactions/aggregate";
import { REACTION_IDS, type ReactionId, type Reactions } from "../reactions/reaction-set";
import type { SquintData } from "../store/types";
import type { SquiggyEvent } from "./events";

interface Reacted {
  id: string;
  projectId: string;
  reactions?: Reactions;
}

/** Each live reaction on `projectId`'s comments and replies, by `<kind>:<id>:<reaction>:<key>`. */
function liveReactions(data: SquintData, projectId: string): Map<string, ReactionId> {
  const live = new Map<string, ReactionId>();
  const add = (kind: string, targets: readonly Reacted[]) => {
    for (const target of targets) {
      if (target.projectId !== projectId) continue;
      for (const reaction of REACTION_IDS) {
        for (const actor of target.reactions?.[reaction]?.actors ?? []) {
          if (actor.key) live.set(`${kind}:${target.id}:${reaction}:${actor.key}`, reaction);
        }
      }
    }
  };
  add("comment", data.comments);
  add("reply", data.replies);
  return live;
}

/**
 * The reactions that went live on `projectId` between `before` and `after` (a pull's merge): one
 * per guest and reaction newly on a comment or reply. A rename or a re-react of one already
 * there isn't new, and nothing taken off counts.
 */
export function newlyLiveReactions(
  before: SquintData,
  after: SquintData,
  projectId: string,
): ReactionId[] {
  const had = liveReactions(before, projectId);
  return [...liveReactions(after, projectId)].flatMap(([key, reaction]) =>
    had.has(key) ? [] : [reaction],
  );
}

/**
 * What Squiggy plays for a pull's merge (D27): one `reaction-added` for the batch, with its most
 * common new reaction (a tie: the first in the set's order); null when nothing new went live.
 */
export function pulledReactionEvent(
  before: SquintData,
  after: SquintData,
  projectId: string,
): SquiggyEvent | null {
  const reaction = mostCommonReaction(newlyLiveReactions(before, after, projectId));
  return reaction ? { type: "reaction-added", reaction } : null;
}
