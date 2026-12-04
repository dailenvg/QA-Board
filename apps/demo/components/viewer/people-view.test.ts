import { describe, expect, it } from "vitest";
import {
  mentionsMe,
  PEOPLE_FILTERED_OUT,
  PEOPLE_FILTERS,
  PEOPLE_LABEL,
  peopleShows,
} from "./people-view";

describe("Mentions me (D30)", () => {
  it("finds the viewer's key in the comment's mentions or any reply's", () => {
    expect(mentionsMe({ mentions: ["k-ben"] }, [], "k-ben")).toBe(true);
    expect(mentionsMe({}, [{}, { mentions: ["k-ana", "k-ben"] }], "k-ben")).toBe(true);
    expect(mentionsMe({ mentions: ["k-ana"] }, [{ mentions: ["k-ana"] }], "k-ben")).toBe(false);
    expect(mentionsMe({}, [], "k-ben")).toBe(false);
  });

  it("filters only when it's on, in the team's viewer", () => {
    const replies = new Map([["c2", [{ mentions: ["k-ben"] }]]]);
    const shows = peopleShows("mentions", "k-ben", (id) => replies.get(id));
    expect(shows?.({ id: "c1" })).toBe(false);
    expect(shows?.({ id: "c2" })).toBe(true);
    expect(shows?.({ id: "c3", mentions: ["k-ben"] })).toBe(true);
    expect(peopleShows("everyone", "k-ben", () => [])).toBeNull();
    expect(peopleShows("mentions", null, () => [])).toBeNull();
  });
});

describe("Assigned to me (D30)", () => {
  it("shows only the comments assigned to the viewer, never those they're only mentioned in", () => {
    const shows = peopleShows("assigned", "k-ben", () => [{ mentions: ["k-ben"] }]);
    expect(shows?.({ id: "c1", assignee: "k-ben" })).toBe(true);
    expect(shows?.({ id: "c2", assignee: "k-ana" })).toBe(false);
    expect(shows?.({ id: "c3", mentions: ["k-ben"] })).toBe(false);
    expect(peopleShows("assigned", null, () => [])).toBeNull();
  });

  it("sits between Everyone and Mentions me, with its own empty title", () => {
    expect(PEOPLE_FILTERS.map((filter) => PEOPLE_LABEL[filter])).toEqual([
      "Everyone",
      "Assigned to me",
      "Mentions me",
    ]);
    expect(PEOPLE_FILTERED_OUT.assigned).toBe("No comments assigned to you here");
  });
});
