import { describe, expect, it } from "vitest";
import type { ReactionActor, ReactionSummary } from "@/lib/reactions/reaction-set";
import {
  chipName,
  chipTitle,
  countText,
  markerChipWord,
  markerWords,
  pickerName,
  pinReactionsNote,
  reactionNote,
} from "./reaction-copy";

const actor = (name: string, team = true, you = false): ReactionActor => ({
  name,
  ...(team ? { team: true as const } : {}),
  ...(you ? { you: true as const } : {}),
});
const summary = (actors: ReactionActor[]): ReactionSummary => ({
  count: actors.length,
  actors,
  mine: actors.some((entry) => entry.you),
});
const WORKSPACE = { audience: "team", teamCompany: null } as const;
const LINK = { audience: "client", teamCompany: "Acme Studio" } as const;

describe("a chip's name (W3) and title (W4)", () => {
  it("lists the viewer first, marks clients in the workspace, and joins without an Oxford comma", () => {
    const love = summary([actor("Ana"), actor("Guest 2", false), actor("Ben", true, true)]);
    expect(chipName("love", love, WORKSPACE)).toBe(
      "Love it, 3, from you, Ana and Guest 2 (Client)",
    );
    expect(chipTitle("love", love, WORKSPACE)).toBe("Love it: You, Ana, Guest 2 (Client)");
  });

  it("names five, then the rest as a number", () => {
    const hmm = summary([
      actor("Ana"),
      actor("Cleo", false),
      actor("Luis"),
      actor("Dana"),
      actor("Ben"),
      actor("Eve"),
      actor("Fay"),
    ]);
    expect(chipName("hmm", hmm, WORKSPACE)).toBe(
      "Hmm, 7, from Ana, Cleo (Client), Luis, Dana, Ben and 2 others",
    );
    expect(chipTitle("hmm", hmm, WORKSPACE)).toBe("Hmm: Ana, Cleo (Client), Luis, Dana, Ben +2");
    const six = summary(hmm.actors.slice(0, 6));
    expect(chipName("hmm", six, WORKSPACE)).toMatch(/and 1 other$/);
  });

  it("marks the team on a link, with the company or Team, and never the viewer", () => {
    const love = summary([actor("Ana"), actor("Guest 2", false), actor("Me", false, true)]);
    expect(chipName("love", love, LINK)).toBe(
      "Love it, 3, from you, Ana (Acme Studio team) and Guest 2",
    );
    const agree = summary([actor("Ana"), actor("Guest 1", false)]);
    expect(chipName("agree", agree, { audience: "client", teamCompany: null })).toBe(
      "Agree, 2, from Ana (Team) and Guest 1",
    );
  });

  it("tells a guest named Ana from member Ana in both views (B2, U22)", () => {
    const anas = summary([actor("Ana"), actor("Ana", false)]);
    expect(chipName("love", anas, WORKSPACE)).toBe("Love it, 2, from Ana and Ana (Client)");
    expect(chipTitle("love", anas, WORKSPACE)).toBe("Love it: Ana, Ana (Client)");
    expect(chipName("love", anas, LINK)).toBe("Love it, 2, from Ana (Acme Studio team) and Ana");
    expect(chipTitle("love", anas, LINK)).toBe("Love it: Ana (Acme Studio team), Ana");
  });

  it("caps the count at 99+, in the name too (W5)", () => {
    const many = summary([
      actor("you", true, true),
      ...Array.from({ length: 133 }, () => actor("X")),
    ]);
    expect(countText(134)).toBe("99+");
    expect(countText(99)).toBe("99");
    expect(chipName("love", many, WORKSPACE)).toMatch(
      /^Love it, 99\+, from you, X, X, X, X and 129 others$/,
    );
  });
});

describe("the picker's name (W7) and the live note (W9)", () => {
  it("names a comment by its number and a reply by its author", () => {
    expect(pickerName({ kind: "comment", number: "T1" })).toBe("React to comment T1");
    expect(pickerName({ kind: "reply", author: "Ben" })).toBe("React to the reply by Ben");
    expect(reactionNote("good", true, { kind: "comment", number: "3" })).toBe(
      "Looks good added to comment 3.",
    );
    expect(reactionNote("dislike", false, { kind: "reply", author: "Ben" })).toBe(
      "Dislike removed from the reply by Ben.",
    );
  });
});

describe("the pin's reactions note (W27)", () => {
  const some = (count: number): ReactionSummary => ({
    count,
    actors: Array.from({ length: count }, (_, index) => ({ name: `P${index}` })),
    mine: false,
  });

  it("lists each reaction with its count in set order, after a comma, with no multiplication sign", () => {
    expect(pinReactionsNote({ hmm: some(1), love: some(3) })).toBe(", reactions: Love it 3, Hmm 1");
    expect(pinReactionsNote({ good: some(1) })).toBe(", reactions: Looks good 1");
  });

  it("is empty for none", () => {
    expect(pinReactionsNote(undefined)).toBe("");
    expect(pinReactionsNote({})).toBe("");
  });
});

describe("the marker's words (W33)", () => {
  it("is Client in the workspace, the company on a link, else Team", () => {
    const team = { audience: "team", teamCompany: null } as const;
    const link = { audience: "client", teamCompany: "Acme Studio" } as const;
    const anonymous = { audience: "client", teamCompany: null } as const;
    expect([markerWords(team), markerChipWord(team)]).toEqual(["Client", "Client"]);
    expect([markerWords(link), markerChipWord(link)]).toEqual(["Acme Studio team", "Acme Studio"]);
    expect([markerWords(anonymous), markerChipWord(anonymous)]).toEqual(["Team", "Team"]);
  });
});
