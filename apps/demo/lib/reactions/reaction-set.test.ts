import { describe, expect, it } from "vitest";
import { MOODS } from "@/components/brand/mascot/moods";
import { isReactionId, REACTION_IDS, REACTION_LABEL, REACTION_MOODS } from "./reaction-set";

describe("the reaction set", () => {
  it("is the brief's six, in its order, with its names", () => {
    expect(REACTION_IDS).toEqual(["love", "agree", "hmm", "wow", "good", "dislike"]);
    expect(REACTION_IDS.map((id) => REACTION_LABEL[id])).toEqual([
      "Love it",
      "Agree",
      "Hmm",
      "Wow",
      "Looks good",
      "Dislike",
    ]);
  });

  it("gives each reaction a Squiggy mood that exists, no two the same", () => {
    const moods = REACTION_IDS.map((id) => REACTION_MOODS[id]);
    expect(moods).toEqual(["happy", "listening", "thinking", "surprised", "resolved", "stressed"]);
    for (const mood of moods) expect(MOODS).toContain(mood);
    expect(new Set(moods).size).toBe(REACTION_IDS.length);
  });

  it("knows its own ids, and nothing else", () => {
    for (const id of REACTION_IDS) expect(isReactionId(id)).toBe(true);
    for (const other of ["", "Love", "laugh", "love ", "toString"]) {
      expect(isReactionId(other)).toBe(false);
    }
  });
});
