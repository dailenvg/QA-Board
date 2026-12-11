import { firstLine } from "@/components/viewer/first-line";
import { mostCommonReaction } from "../reactions/aggregate";
import { REACTION_IDS, type ReactionId, type Reactions } from "../reactions/reaction-set";
import type { SquintData } from "../store/types";
import type { SquiggyEvent } from "./events";

/** Where this browser keeps, per workspace, when the newest reaction it has seen went live. */
export const SEEN_REACTIONS_KEY = "squint:seen-reactions";

/** Someone else's comment reaction in the workspace, as the Overview's sighting reads it. */
export interface OthersReaction {
  projectId: string;
  commentId: string;
  /** The reply it's on; null for the comment itself. */
  replyId: string | null;
  /** The first line of what was reacted to. */
  subject: string;
  reaction: ReactionId;
  /** Who reacted: their key, else their name. */
  who: string;
  /** When it went live (epoch ms, the server's clock). */
  at: number;
}

type ReactionsArrived = Extract<SquiggyEvent, { type: "reactions-arrived" }>;

type Store = Pick<Storage, "getItem" | "setItem">;

interface Target {
  projectId: string;
  commentId: string;
  replyId: string | null;
  body: string;
  reactions?: Reactions;
}

/** The reactions on `target` from anyone but the viewer, with when they went live. */
function othersOn(target: Target): OthersReaction[] {
  const { projectId, commentId, replyId } = target;
  return REACTION_IDS.flatMap((reaction) =>
    (target.reactions?.[reaction]?.actors ?? []).flatMap((actor) =>
      actor.you || actor.at === undefined
        ? []
        : [
            {
              projectId,
              commentId,
              replyId,
              subject: firstLine(target.body).trim(),
              reaction,
              who: actor.key ?? actor.name,
              at: actor.at,
            },
          ],
    ),
  );
}

/** Every reaction in `data` from someone other than the viewer, on comments and replies. */
export function othersReactions(data: SquintData): OthersReaction[] {
  return [
    ...data.comments.flatMap((comment) =>
      othersOn({ ...comment, commentId: comment.id, replyId: null }),
    ),
    ...data.replies.flatMap((reply) => othersOn({ ...reply, replyId: reply.id })),
  ];
}

/** When the newest of `reactions` went live; null for none. */
export function newestAt(reactions: readonly OthersReaction[]): number | null {
  return reactions.reduce<number | null>((newest, { at }) => Math.max(newest ?? at, at), null);
}

function readMarks(store: Store): Record<string, number> {
  try {
    const value: unknown = JSON.parse(store.getItem(SEEN_REACTIONS_KEY) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
    );
  } catch {
    return {};
  }
}

/**
 * The comment or reply with the most of `fresh` (a tie: the one reacted to last), as Squiggy says
 * it: its most common new reaction and how many, and how many people reacted there.
 */
function arrival(fresh: readonly OthersReaction[]): ReactionsArrived | null {
  const byTarget = new Map<string, OthersReaction[]>();
  for (const entry of fresh) {
    const key = `${entry.commentId}/${entry.replyId ?? ""}`;
    byTarget.set(key, [...(byTarget.get(key) ?? []), entry]);
  }
  let busiest: OthersReaction[] = [];
  for (const group of byTarget.values()) {
    const more = group.length - busiest.length;
    if (more > 0 || (more === 0 && (newestAt(group) ?? 0) > (newestAt(busiest) ?? 0))) {
      busiest = group;
    }
  }
  const first = busiest[0];
  const reaction = mostCommonReaction(busiest.map((entry) => entry.reaction));
  if (!first || !reaction) return null;
  return {
    type: "reactions-arrived",
    reaction,
    count: busiest.filter((entry) => entry.reaction === reaction).length,
    people: new Set(busiest.map((entry) => entry.who)).size,
    subject: first.subject,
    projectId: first.projectId,
    commentId: first.commentId,
  };
}

/**
 * Others' reactions this browser hasn't seen yet in `workspaceId`, as one line's worth for the
 * comment or reply with the most of them, marking all of them seen; null when none are new.
 * The first sighting in a workspace only marks what's there: Squiggy never brings up old ones.
 * `held` (a sign-off is being greeted, or storage is full): says nothing and leaves the mark, so
 * they come next time.
 * With storage blocked, nothing is remembered and nothing is new, so Squiggy never repeats itself.
 */
export function reactionSighting(
  workspaceId: string,
  reactions: readonly OthersReaction[],
  held: boolean,
  storage: () => Store = () => localStorage,
): ReactionsArrived | null {
  if (held) return null;
  try {
    const store = storage();
    const marks = readMarks(store);
    const mark = marks[workspaceId];
    const fresh = mark === undefined ? [] : reactions.filter(({ at }) => at > mark);
    if (mark !== undefined && fresh.length === 0) return null;
    const seen = newestAt(mark === undefined ? reactions : fresh) ?? 0;
    store.setItem(SEEN_REACTIONS_KEY, JSON.stringify({ ...marks, [workspaceId]: seen }));
    return arrival(fresh);
  } catch {
    return null;
  }
}
