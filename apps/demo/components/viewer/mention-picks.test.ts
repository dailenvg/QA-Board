import { describe, expect, it } from "vitest";
import type { Person } from "@/lib/workspace/types";
import { mentionsToSend, pickedMentions, picksFor } from "./mention-picks";

const ANA = { key: "k-ana", name: "Ana Ruiz" };
const BEN = { key: "k-ben", name: "Ben Ito" };

describe("pickedMentions (D22)", () => {
  it("keeps the picks whose @Name is still in the words, each once", () => {
    expect(pickedMentions("@Ana Ruiz and @Ben Ito", [ANA, BEN, ANA])).toEqual(["k-ana", "k-ben"]);
    expect(pickedMentions("@Ana Ruiz and Ben", [ANA, BEN])).toEqual(["k-ana"]);
    expect(pickedMentions("@Ana Ruizz", [ANA])).toEqual([]);
  });
});

describe("mentionsToSend (§4.2)", () => {
  it("sends a new comment's mentions only when there are some", () => {
    expect(mentionsToSend("@Ben Ito hi", [BEN])).toEqual(["k-ben"]);
    expect(mentionsToSend("hi", [BEN])).toBeUndefined();
    expect(mentionsToSend("hi", [])).toBeUndefined();
  });

  it("sends an edit's mentions only when they differ from the loaded set, in any order", () => {
    expect(mentionsToSend("@Ben Ito @Ana Ruiz", [BEN, ANA], ["k-ana", "k-ben"])).toBeUndefined();
    expect(mentionsToSend("@Ben Ito", [BEN, ANA], ["k-ana", "k-ben"])).toEqual(["k-ben"]);
    expect(mentionsToSend("nobody", [BEN], ["k-ben"])).toEqual([]);
  });
});

describe("picksFor", () => {
  const people: Person[] = [
    { key: "k-ana", name: "Ana Ruiz", avatarSrc: null, you: false },
    { key: "k-ben", name: "Ben Ito", avatarSrc: null, you: true },
    { key: "k-nameless", name: null, avatarSrc: null, you: false },
  ];

  it("starts an editor from who the words mention now, by current name", () => {
    expect(picksFor(["k-ben", "k-gone", "k-nameless"], people)).toEqual([BEN]);
    expect(picksFor(undefined, people)).toEqual([]);
    expect(picksFor(["k-ben"], null)).toEqual([]);
  });
});
