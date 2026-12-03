import { describe, expect, it } from "vitest";
import type { Person } from "@/lib/workspace/types";
import { clipRanges, mentionRuns, mentionSpans } from "./mention-spans";

const person = (key: string, name: string | null, you = false): Person => ({
  key,
  name,
  avatarSrc: null,
  you,
});

const PEOPLE = [
  person("k-ana", "Ana"),
  person("k-ana-lee", "Ana Lee"),
  person("k-ben", "Ben Ito", true),
  person("k-nameless", null),
];

describe("mentionSpans", () => {
  it("finds every @Name standing on its own, and none inside a word or an address", () => {
    expect(mentionSpans("@Ben Ito, ask @Ben Ito.", "Ben Ito")).toEqual([
      { start: 0, end: 8 },
      { start: 14, end: 22 },
    ]);
    expect(mentionSpans("(@Ana) and\n@Ana", "Ana")).toEqual([
      { start: 1, end: 5 },
      { start: 11, end: 15 },
    ]);
    expect(mentionSpans("ana@Ana.test @Anala @Ana_b", "Ana")).toEqual([]);
    expect(mentionSpans("@ana", "Ana")).toEqual([]);
  });
});

describe("mentionRuns (U16, D26)", () => {
  it("marks the current names of the members mentioned, the viewer's own as theirs", () => {
    const body = "@Ana and @Ben Ito, see this";
    expect(mentionRuns(body, ["k-ben", "k-ana"], PEOPLE)).toEqual([
      { start: 0, end: 4, you: false },
      { start: 9, end: 17, you: true },
    ]);
  });

  it("leaves a renamed member's old name plain (R7), and anyone not mentioned or not here", () => {
    const renamed = [person("k-ana", "Ana Ruiz"), ...PEOPLE.slice(1)];
    expect(mentionRuns("@Ana, please", ["k-ana"], renamed)).toEqual([]);
    expect(mentionRuns("@Ana, please", ["k-gone"], PEOPLE)).toEqual([]);
    expect(mentionRuns("@Ana Lee, please", [], PEOPLE)).toEqual([]);
    expect(mentionRuns("@Ana Lee, please", ["k-nameless"], PEOPLE)).toEqual([]);
  });

  it("marks nothing without people: a guest sees the words alone (D23)", () => {
    expect(mentionRuns("@Ana", ["k-ana"], null)).toEqual([]);
  });

  it("lets the longer name win where two overlap", () => {
    expect(mentionRuns("@Ana Lee and @Ana", ["k-ana", "k-ana-lee"], PEOPLE)).toEqual([
      { start: 0, end: 8, you: false },
      { start: 13, end: 17, you: false },
    ]);
  });
});

describe("clipRanges", () => {
  it("cuts search ranges to a slice and counts them from its start", () => {
    const ranges = [
      { start: 0, end: 3 },
      { start: 5, end: 9 },
      { start: 12, end: 14 },
    ];
    expect(clipRanges(ranges, 6, 12)).toEqual([{ start: 0, end: 3 }]);
    expect(clipRanges(ranges, 2, 6)).toEqual([
      { start: 0, end: 1 },
      { start: 3, end: 4 },
    ]);
    expect(clipRanges(ranges, 14, 20)).toEqual([]);
  });
});
