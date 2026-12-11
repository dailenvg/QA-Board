import { describe, expect, it } from "vitest";
import { summarise } from "../reactions/aggregate";
import type { ReactionId } from "../reactions/reaction-set";
import type { Comment, Reply, SquintData } from "../store/types";
import { newlyLiveReactions, pulledReactionEvent } from "./pulled-reactions";

type Given = Array<[ReactionId, string]>;

const comment = (id: string, projectId: string, given: Given = []): Comment => ({
  id,
  projectId,
  x: 0,
  y: 0,
  body: id,
  author: "Ana",
  status: "active",
  createdAt: 0,
  updatedAt: 0,
  reactions: summarise(
    given.map(([reaction, key]) => ({ reaction, actor: { name: key, key, at: 1 } })),
  ),
});

const reply = (id: string, given: Given = []): Reply => ({
  id,
  commentId: "c1",
  projectId: "p1",
  body: id,
  author: "Ana",
  createdAt: 0,
  reactions: summarise(
    given.map(([reaction, key]) => ({ reaction, actor: { name: key, key, at: 1 } })),
  ),
});

const data = (comments: Comment[], replies: Reply[] = []): SquintData => ({
  version: 3,
  folders: [],
  projects: [],
  comments,
  replies,
  snapshots: [],
  authorName: null,
});

describe("a pull's batch of guests' reactions (D27)", () => {
  it("plays the most common new one, once for the whole batch", () => {
    const before = data([comment("c1", "p1", [["love", "g1"]])], [reply("r1")]);
    const after = data(
      [
        comment("c1", "p1", [
          ["love", "g1"],
          ["hmm", "g2"],
          ["hmm", "g3"],
          ["love", "g4"],
        ]),
      ],
      [reply("r1", [["hmm", "g1"]])],
    );
    expect(newlyLiveReactions(before, after, "p1").sort()).toEqual(["hmm", "hmm", "hmm", "love"]);
    expect(pulledReactionEvent(before, after, "p1")).toEqual({
      type: "reaction-added",
      reaction: "hmm",
    });
  });

  it("breaks a tie by the set's order", () => {
    const before = data([comment("c1", "p1")]);
    const after = data([
      comment("c1", "p1", [
        ["dislike", "g1"],
        ["wow", "g2"],
      ]),
    ]);
    expect(pulledReactionEvent(before, after, "p1")).toEqual({
      type: "reaction-added",
      reaction: "wow",
    });
  });

  it("counts reactions on a comment the same batch brought in", () => {
    const before = data([]);
    const after = data([comment("c9", "p1", [["good", "g1"]])]);
    expect(pulledReactionEvent(before, after, "p1")).toEqual({
      type: "reaction-added",
      reaction: "good",
    });
  });

  it("plays nothing for removals, renames, re-reacts or other projects", () => {
    const before = data([
      comment("c1", "p1", [
        ["love", "g1"],
        ["wow", "g2"],
      ]),
    ]);
    const removed = data([comment("c1", "p1", [["love", "g1"]])]);
    expect(pulledReactionEvent(before, removed, "p1")).toBeNull();
    const renamed = {
      ...before,
      comments: before.comments.map((entry) => ({
        ...entry,
        reactions: summarise([
          { reaction: "love", actor: { name: "Guest 1", key: "g1", at: 5 } },
          { reaction: "wow", actor: { name: "g2", key: "g2", at: 1 } },
        ]),
      })),
    };
    expect(pulledReactionEvent(before, renamed, "p1")).toBeNull();
    const elsewhere = data([...before.comments, comment("c2", "p2", [["love", "g9"]])]);
    expect(pulledReactionEvent(before, elsewhere, "p1")).toBeNull();
  });
});
