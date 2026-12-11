import { describe, expect, it } from "vitest";
import {
  displayActors,
  markedActor,
  mostCommonReaction,
  setByKey,
  summarise,
  toggleIn,
} from "./aggregate";
import type { ReactionActor } from "./reaction-set";

const ana: ReactionActor = { name: "Ana", key: "a", team: true, at: 1 };
const cleo: ReactionActor = { name: "Cleo", key: "c", at: 2 };
const you: ReactionActor = { name: "Ben", key: "b", team: true, you: true, at: 3 };
const luis: ReactionActor = { name: "Luis", key: "l", team: true, at: 4 };

describe("summarise", () => {
  it("counts each reaction's actors in the order given, in the set's order", () => {
    const reactions = summarise([
      { reaction: "dislike", actor: ana },
      { reaction: "love", actor: cleo },
      { reaction: "love", actor: ana },
      { reaction: "hmm", actor: luis },
    ]);
    expect(Object.keys(reactions)).toEqual(["love", "hmm", "dislike"]);
    expect(reactions.love).toEqual({ count: 2, actors: [cleo, ana], mine: false });
    expect(reactions.hmm).toEqual({ count: 1, actors: [luis], mine: false });
    expect(reactions.dislike).toEqual({ count: 1, actors: [ana], mine: false });
  });

  it("marks a reaction mine only where the viewer is one of its actors", () => {
    const reactions = summarise([
      { reaction: "love", actor: ana },
      { reaction: "love", actor: you },
      { reaction: "wow", actor: cleo },
    ]);
    expect(reactions.love?.mine).toBe(true);
    expect(reactions.wow?.mine).toBe(false);
  });

  it("leaves out what nobody gave: none at all is an empty object", () => {
    expect(summarise([])).toEqual({});
    const reactions = summarise([{ reaction: "agree", actor: ana }]);
    expect(reactions).not.toHaveProperty("love");
    for (const summary of Object.values(reactions)) {
      expect(summary.count).toBe(summary.actors.length);
    }
  });
});

describe("displayActors", () => {
  it("puts the viewer first and keeps everyone else oldest first", () => {
    const summary = { count: 4, actors: [ana, cleo, you, luis], mine: true };
    expect(displayActors(summary)).toEqual([you, ana, cleo, luis]);
  });

  it("never reorders the summary itself, so storage and export keep oldest first", () => {
    const actors = [ana, you, cleo];
    const summary = { count: 3, actors, mine: true };
    displayActors(summary);
    expect(summary.actors).toEqual([ana, you, cleo]);
    expect(summary.actors).toBe(actors);
  });

  it("keeps the order as it is when the viewer isn't there", () => {
    expect(displayActors({ actors: [cleo, ana, luis] })).toEqual([cleo, ana, luis]);
    expect(displayActors({ actors: [] })).toEqual([]);
  });
});

describe("toggleIn", () => {
  it("adds the viewer last, as the newest, and takes them back out", () => {
    const reactions = { love: { count: 1, actors: [ana], mine: false } };
    const on = toggleIn(reactions, "love", { name: "Ben", key: "b", team: true }, true);
    expect(on.love).toEqual({
      count: 2,
      actors: [ana, { name: "Ben", key: "b", team: true, you: true }],
      mine: true,
    });
    expect(reactions.love.count).toBe(1);
    expect(toggleIn(on, "love", you, false)).toEqual(reactions);
  });

  it("keeps the set's order and drops a reaction nobody's left on", () => {
    const on = toggleIn({ dislike: { count: 1, actors: [cleo], mine: false } }, "agree", you, true);
    expect(Object.keys(on)).toEqual(["agree", "dislike"]);
    expect(toggleIn(on, "agree", you, false)).toEqual({
      dislike: { count: 1, actors: [cleo], mine: false },
    });
    expect(toggleIn(undefined, "wow", you, false)).toEqual({});
  });

  it("is the same object when nothing changes", () => {
    const reactions = { hmm: { count: 1, actors: [you], mine: true } };
    expect(toggleIn(reactions, "hmm", you, true)).toBe(reactions);
  });
});

describe("setByKey", () => {
  const guest = { name: "Guest 2", key: "g-2", at: 5 };
  const loved = { love: { count: 2, actors: [ana, you], mine: true } };

  it("adds someone last, as the newest, keeping the viewer's own mine", () => {
    expect(setByKey(loved, "love", guest, true)).toEqual({
      love: { count: 3, actors: [ana, you, guest], mine: true },
    });
  });

  it("renames them in place, their time only moving forward", () => {
    const on = setByKey(loved, "love", guest, true);
    const renamed = setByKey(on, "love", { ...guest, name: "Cleo", at: 4 }, true);
    expect(renamed.love?.actors).toEqual([ana, you, { ...guest, name: "Cleo", at: 5 }]);
    const later = setByKey(renamed, "love", { ...guest, name: "Cleo", at: 9 }, true);
    expect(later.love?.actors.at(-1)).toEqual({ ...guest, name: "Cleo", at: 9 });
  });

  it("takes them out by key, dropping a reaction nobody's left on", () => {
    const on = setByKey(undefined, "hmm", guest, true);
    expect(on).toEqual({ hmm: { count: 1, actors: [guest], mine: false } });
    expect(setByKey(on, "hmm", { ...guest, name: "Someone else" }, false)).toEqual({});
  });

  it("is the same object when nothing changes", () => {
    const on = setByKey(loved, "love", guest, true);
    expect(setByKey(on, "love", guest, true)).toBe(on);
    expect(setByKey(loved, "wow", guest, false)).toBe(loved);
  });
});

describe("markedActor", () => {
  it("marks the side the viewer isn't on, never the viewer", () => {
    expect(markedActor(cleo, "team")).toBe(true);
    expect(markedActor(ana, "team")).toBe(false);
    expect(markedActor(ana, "client")).toBe(true);
    expect(markedActor(cleo, "client")).toBe(false);
    expect(markedActor(you, "team")).toBe(false);
    expect(markedActor({ name: "Guest 1", you: true }, "team")).toBe(false);
  });
});

describe("mostCommonReaction", () => {
  it("picks the most common, a tie going to the first in the set's order", () => {
    expect(mostCommonReaction(["hmm", "love", "hmm"])).toBe("hmm");
    expect(mostCommonReaction(["dislike", "wow", "wow", "dislike"])).toBe("wow");
    expect(mostCommonReaction(["good"])).toBe("good");
    expect(mostCommonReaction([])).toBeNull();
  });
});
