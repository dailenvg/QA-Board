import { describe, expect, it } from "vitest";
import { mentionsMe, peopleShows } from "./people-view";

describe("Mentions me (D30)", () => {
  it("finds the viewer's key in the comment's mentions or any reply's", () => {
    expect(mentionsMe({ mentions: ["k-ben"] }, [], "k-ben")).toBe(true);
    expect(mentionsMe({}, [{}, { mentions: ["k-ana", "k-ben"] }], "k-ben")).toBe(true);
    expect(mentionsMe({ mentions: ["k-ana"] }, [{ mentions: ["k-ana"] }], "k-ben")).toBe(false);
    expect(mentionsMe({}, [], "k-ben")).toBe(false);
  });

  it("filters only when it's on and there's someone to be", () => {
    const replies = new Map([["c2", [{ mentions: ["k-ben"] }]]]);
    const shows = peopleShows("mentions", "k-ben", (id) => replies.get(id));
    expect(shows?.({ id: "c1" })).toBe(false);
    expect(shows?.({ id: "c2" })).toBe(true);
    expect(shows?.({ id: "c3", mentions: ["k-ben"] })).toBe(true);
    expect(peopleShows("everyone", "k-ben", () => [])).toBeNull();
    expect(peopleShows("mentions", null, () => [])).toBeNull();
  });
});
