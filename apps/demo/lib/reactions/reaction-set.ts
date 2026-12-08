import type { Mood } from "@/components/brand/mascot/moods";

/**
 * Comment reactions: six fixed Squiggy stickers a member or a guest puts on a comment or a reply.
 * Called "comment reactions" in code, so they never mix with Squiggy's own `reaction` (his
 * response to an event, lib/squiggy/reaction.ts). Pure and browser-safe: the server, the store
 * and the UI share these.
 */

/**
 * Every reaction, in the one order used everywhere: chips, the picker, export and the digest.
 * `good` and `dislike` were `watching` and `later` until 068 renamed them.
 */
export const REACTION_IDS = ["love", "agree", "hmm", "wow", "good", "dislike"] as const;

export type ReactionId = (typeof REACTION_IDS)[number];

/** Each reaction's name, as chips, the picker, Who reacted, export and the digest say it. */
export const REACTION_LABEL: Record<ReactionId, string> = {
  love: "Love it",
  agree: "Agree",
  hmm: "Hmm",
  wow: "Wow",
  good: "Looks good",
  dislike: "Dislike",
};

/**
 * The Squiggy mood each reaction stands for, which the live mascot plays when one lands. The
 * sticker has its own art per reaction (SquiggySticker), not this mood's pose.
 */
export const REACTION_MOODS: Record<ReactionId, Mood> = {
  love: "happy",
  agree: "listening",
  hmm: "thinking",
  wow: "surprised",
  good: "resolved",
  dislike: "stressed",
};

/** The name a member's reaction keeps when their account has none (W22). */
export const UNNAMED_MEMBER = "Team member";

/** An unnamed guest's name on a review link, by their number there (W22). */
export function guestName(number: number): string {
  return `Guest ${number}`;
}

/** Someone who reacted, as the viewer may see them. */
export interface ReactionActor {
  name: string;
  /** Workspace only: their person key or guest key, for merging. Never shown. */
  key?: string;
  /** The viewer themself. */
  you?: true;
  /** A workspace member. Set by the server from the reaction's origin, never from a name. */
  team?: true;
  /** Workspace only: when the reaction went live (epoch ms). */
  at?: number;
}

/** One reaction on one comment or reply: who, oldest first, and whether the viewer is one. */
export interface ReactionSummary {
  /** Always `actors.length`. */
  count: number;
  actors: ReactionActor[];
  mine: boolean;
}

/** A comment's or a reply's reactions, in `REACTION_IDS` order; only those with someone on them. */
export type Reactions = Partial<Record<ReactionId, ReactionSummary>>;

/** Whether `value` is one of the six reactions. */
export function isReactionId(value: string): value is ReactionId {
  return (REACTION_IDS as readonly string[]).includes(value);
}
