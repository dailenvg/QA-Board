import { describe, expect, it } from "vitest";
import type { Reactions } from "@/lib/reactions/reaction-set";
import {
  filterByReaction,
  hidesOnToggle,
  loveCount,
  REACTION_FILTER_LABEL,
  REACTION_FILTERED_OUT,
  showsReaction,
} from "./reaction-view";

const some = (count: number) => ({
  count,
  actors: Array.from({ length: count }, (_, index) => ({ name: `P${index}` })),
  mine: false,
});
const comment = (id: string, reactions?: Reactions) => ({
  id,
  ...(reactions ? { reactions } : {}),
});

const LOVED = comment("loved", { love: some(3) });
const HMM = comment("hmm", { hmm: some(1), love: some(1) });
const BARE = comment("bare");
const COMMENTS = [LOVED, HMM, BARE];

describe("the Reactions filter (D22, U17)", () => {
  it("reads as no filter by default (W24), and the other is Needs thought", () => {
    expect(REACTION_FILTER_LABEL).toEqual({ any: "All comments", hmm: "Needs thought" });
    expect(REACTION_FILTERED_OUT).toBe("No comments need thought here");
  });

  it("shows every comment for any, and those with a Hmm on them for Needs thought", () => {
    expect(filterByReaction(COMMENTS, "any")).toBe(COMMENTS);
    expect(filterByReaction(COMMENTS, "hmm").map((entry) => entry.id)).toEqual(["hmm"]);
    expect(showsReaction(BARE, "hmm")).toBe(false);
    expect(showsReaction(LOVED, "hmm")).toBe(false);
    expect(showsReaction(BARE, "any")).toBe(true);
  });

  it("counts a comment's love, none for no reactions", () => {
    expect(loveCount(LOVED)).toBe(3);
    expect(loveCount(HMM)).toBe(1);
    expect(loveCount(BARE)).toBe(0);
  });
});

describe("hidesOnToggle: taking back the last Hmm under Needs thought", () => {
  const target = { commentId: "hmm" };
  it("hides when it was the comment's only Hmm", () => {
    expect(hidesOnToggle(comment("c", { hmm: some(1) }), target, "hmm", false, "hmm")).toBe(true);
  });

  it("keeps the comment while another Hmm stays, or for any other reaction, filter or toggle on", () => {
    expect(hidesOnToggle(comment("c", { hmm: some(2) }), target, "hmm", false, "hmm")).toBe(false);
    expect(hidesOnToggle(comment("c", { love: some(1) }), target, "love", false, "hmm")).toBe(
      false,
    );
    expect(hidesOnToggle(comment("c", { hmm: some(1) }), target, "hmm", true, "hmm")).toBe(false);
    expect(hidesOnToggle(comment("c", { hmm: some(1) }), target, "hmm", false, "any")).toBe(false);
  });

  it("ignores a reply's reactions: only the comment's own count", () => {
    const reply = { commentId: "hmm", replyId: "r-1" };
    expect(hidesOnToggle(comment("c", { hmm: some(1) }), reply, "hmm", false, "hmm")).toBe(false);
  });
});
