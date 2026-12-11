import { describe, expect, it } from "vitest";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import { reactionsArrivedLine } from "./reactions-arrived-line";

const line = (reaction: ReactionId, count: number, subject = "Make the hero bigger") =>
  reactionsArrivedLine({
    kind: "reactions-arrived",
    reaction,
    count,
    people: count,
    subject,
    href: "/p/p1?comment=c1",
  });

describe("Squiggy's line for others' new reactions (W28)", () => {
  it("has a line for one person and for more, for each reaction", () => {
    const s = "“Make the hero bigger”";
    expect(line("love", 1)).toBe(`Someone loves ${s}.`);
    expect(line("love", 3)).toBe(`3 people love ${s}.`);
    expect(line("agree", 1)).toBe(`Someone agrees with ${s}.`);
    expect(line("agree", 2)).toBe(`2 people agree with ${s}.`);
    expect(line("hmm", 1)).toBe(`Someone's not sure about ${s}.`);
    expect(line("hmm", 4)).toBe(`4 people aren't sure about ${s}.`);
    expect(line("wow", 1)).toBe(`Someone's surprised by ${s}.`);
    expect(line("wow", 2)).toBe(`2 people are surprised by ${s}.`);
    expect(line("good", 1)).toBe(`Someone thinks ${s} looks good.`);
    expect(line("good", 5)).toBe(`5 people think ${s} looks good.`);
    expect(line("dislike", 1)).toBe(`Someone dislikes ${s}.`);
    expect(line("dislike", 2)).toBe(`2 people dislike ${s}.`);
  });

  it("cuts a long first line at 32 characters, at a space, with an ellipsis", () => {
    expect(line("hmm", 1, "Footer links feel cramped on small screens")).toBe(
      "Someone's not sure about “Footer links feel cramped on…”.",
    );
  });

  it("says “a comment”, unquoted, when there are no words to quote", () => {
    expect(line("love", 1, "")).toBe("Someone loves a comment.");
    expect(line("good", 2, "   ")).toBe("2 people think a comment looks good.");
  });
});
