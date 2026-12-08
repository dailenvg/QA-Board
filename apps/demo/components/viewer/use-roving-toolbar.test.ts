import { describe, expect, it } from "vitest";
import { keyAfterRemoval, moveIndex } from "./use-roving-toolbar";

describe("moveIndex", () => {
  it("moves with Left and Right, wrapping, and jumps with Home and End", () => {
    expect(moveIndex("ArrowRight", 0, 3)).toBe(1);
    expect(moveIndex("ArrowRight", 2, 3)).toBe(0);
    expect(moveIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(moveIndex("Home", 2, 3)).toBe(0);
    expect(moveIndex("End", 0, 3)).toBe(2);
  });

  it("takes Up and Down only as aliases, and ignores other keys", () => {
    expect(moveIndex("ArrowDown", 0, 3)).toBe(-1);
    expect(moveIndex("ArrowDown", 0, 3, true)).toBe(1);
    expect(moveIndex("ArrowUp", 0, 3, true)).toBe(2);
    expect(moveIndex("Enter", 0, 3)).toBe(-1);
    expect(moveIndex("ArrowRight", 0, 0)).toBe(-1);
  });
});

describe("keyAfterRemoval (U12)", () => {
  const ADD = ["add"];
  it("goes to the next chip, else the one before, else Add", () => {
    expect(keyAfterRemoval(["love", "hmm", "wow", "add"], ["love", "wow", "add"], "hmm", ADD)).toBe(
      "wow",
    );
    expect(keyAfterRemoval(["love", "wow", "add"], ["love", "add"], "wow", ADD)).toBe("love");
    expect(keyAfterRemoval(["love", "add"], ["add"], "love", ADD)).toBe("add");
  });

  it("leaves it to the caller's fallback once nothing is left (a read-only bar)", () => {
    expect(keyAfterRemoval(["love", "add"], [], "love", ADD)).toBeNull();
  });
});
