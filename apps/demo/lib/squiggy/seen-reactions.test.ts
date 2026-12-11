import { describe, expect, it } from "vitest";
import { summarise } from "../reactions/aggregate";
import type { ReactionActor, ReactionId } from "../reactions/reaction-set";
import type { Comment, Reply, SquintData } from "../store/types";
import {
  newestAt,
  othersReactions,
  reactionSighting,
  SEEN_REACTIONS_KEY,
  type OthersReaction,
} from "./seen-reactions";

const memory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    storage: () => ({
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
    }),
  };
};

const marks = (kept: Map<string, string>): unknown =>
  JSON.parse(kept.get(SEEN_REACTIONS_KEY) ?? "null");

const seen = (
  commentId: string,
  reaction: ReactionId,
  who: string,
  at: number,
  replyId: string | null = null,
): OthersReaction => ({
  projectId: "p1",
  commentId,
  replyId,
  subject: `About ${replyId ?? commentId}`,
  reaction,
  who,
  at,
});

describe("othersReactions", () => {
  const actor = (name: string, at?: number, you?: true): ReactionActor => ({
    name,
    key: `k-${name}`,
    ...(at === undefined ? {} : { at }),
    ...(you ? { you } : {}),
  });
  const comment: Comment = {
    id: "c1",
    projectId: "p1",
    x: 0,
    y: 0,
    body: "\nMake the hero bigger\nand bolder",
    author: "Ana",
    status: "active",
    createdAt: 0,
    updatedAt: 0,
    reactions: summarise([
      { reaction: "love", actor: actor("Ana", 5) },
      { reaction: "love", actor: actor("Ben", 6, true) },
      { reaction: "hmm", actor: actor("Old") },
    ]),
  };
  const reply: Reply = {
    id: "r1",
    commentId: "c1",
    projectId: "p1",
    body: "On it.",
    author: "Ben",
    createdAt: 0,
    reactions: summarise([{ reaction: "good", actor: actor("Cleo", 7) }]),
  };
  const data: SquintData = {
    version: 3,
    folders: [],
    projects: [],
    comments: [comment],
    replies: [reply],
    snapshots: [],
    authorName: null,
  };

  it("reads others' reactions with when they went live, never the viewer's own", () => {
    const reactions = othersReactions(data);
    expect(reactions).toEqual([
      {
        projectId: "p1",
        commentId: "c1",
        replyId: null,
        subject: "Make the hero bigger",
        reaction: "love",
        who: "k-Ana",
        at: 5,
      },
      {
        projectId: "p1",
        commentId: "c1",
        replyId: "r1",
        subject: "On it.",
        reaction: "good",
        who: "k-Cleo",
        at: 7,
      },
    ]);
    expect(newestAt(reactions)).toBe(7);
    expect(newestAt([])).toBeNull();
  });
});

describe("reactionSighting", () => {
  it("on the first visit only marks what's there", () => {
    const { kept, storage } = memory();
    expect(reactionSighting("w1", [seen("c1", "love", "a", 5)], false, storage)).toBeNull();
    expect(marks(kept)).toEqual({ w1: 5 });
    const empty = memory();
    expect(reactionSighting("w1", [], false, empty.storage)).toBeNull();
    expect(marks(empty.kept)).toEqual({ w1: 0 });
  });

  it("says newer ones once, for the comment with the most, then never again", () => {
    const { kept, storage } = memory();
    const old = seen("c1", "love", "a", 5);
    reactionSighting("w1", [old], false, storage);
    const later = [
      old,
      seen("c1", "wow", "b", 8),
      seen("c2", "hmm", "a", 6),
      seen("c2", "hmm", "c", 7),
      seen("c2", "love", "c", 9),
    ];
    expect(reactionSighting("w1", later, false, storage)).toEqual({
      type: "reactions-arrived",
      reaction: "hmm",
      count: 2,
      people: 2,
      subject: "About c2",
      projectId: "p1",
      commentId: "c2",
    });
    expect(marks(kept)).toEqual({ w1: 9 });
    expect(reactionSighting("w1", later, false, storage)).toBeNull();
  });

  it("names a reply's words and links its comment; a tie goes to the one reacted to last", () => {
    const { storage } = memory();
    reactionSighting("w1", [], false, storage);
    const sighted = reactionSighting(
      "w1",
      [seen("c1", "love", "a", 3), seen("c1", "good", "b", 4, "r1")],
      false,
      storage,
    );
    expect(sighted).toMatchObject({ reaction: "good", subject: "About r1", commentId: "c1" });
  });

  it("keeps each workspace's mark apart", () => {
    const { kept, storage } = memory();
    reactionSighting("w1", [seen("c1", "love", "a", 5)], false, storage);
    reactionSighting("w2", [seen("c9", "love", "a", 2)], false, storage);
    expect(marks(kept)).toEqual({ w1: 5, w2: 2 });
  });

  it("yields to a sign-off: says nothing and leaves the mark, so it comes next time", () => {
    const { kept, storage } = memory();
    reactionSighting("w1", [], false, storage);
    const fresh = [seen("c1", "wow", "a", 4)];
    expect(reactionSighting("w1", fresh, true, storage)).toBeNull();
    expect(marks(kept)).toEqual({ w1: 0 });
    expect(reactionSighting("w1", fresh, false, storage)).toMatchObject({ reaction: "wow" });
  });

  it("waits while storage is full: no line, the mark kept, then the line once there's room (D1)", () => {
    const { kept, storage } = memory();
    reactionSighting("w1", [seen("c1", "love", "a", 5)], false, storage);
    const fresh = [seen("c1", "love", "a", 5), seen("c2", "hmm", "b", 9)];
    const full = true;
    expect(reactionSighting("w1", fresh, full, storage)).toBeNull();
    expect(marks(kept)).toEqual({ w1: 5 });
    expect(reactionSighting("w1", fresh, !full, storage)).toMatchObject({
      reaction: "hmm",
      commentId: "c2",
    });
    expect(marks(kept)).toEqual({ w1: 9 });
  });

  it("stays quiet when storage is blocked, and starts afresh when it's odd", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(reactionSighting("w1", [seen("c1", "love", "a", 5)], false, blocked)).toBeNull();
    const { kept, storage } = memory();
    kept.set(SEEN_REACTIONS_KEY, "{not json");
    expect(reactionSighting("w1", [seen("c1", "love", "a", 5)], false, storage)).toBeNull();
    expect(marks(kept)).toEqual({ w1: 5 });
  });
});
