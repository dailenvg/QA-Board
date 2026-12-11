import { describe, expect, it } from "vitest";
import type { Comment } from "@/lib/store/types";
import { pinLabel } from "./pin-label";

const comment = (extra: Partial<Comment> = {}): Comment => ({
  id: "c-1",
  projectId: "p-1",
  x: 1,
  y: 1,
  body: "Hi",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});
const some = (count: number) => ({
  count,
  actors: Array.from({ length: count }, (_, index) => ({ name: `P${index}` })),
  mine: false,
});

describe("pinLabel", () => {
  it("names the comment, its author, team-only, resolved and priority as before", () => {
    expect(pinLabel("3", comment())).toBe("Comment 3 by Ana");
    expect(pinLabel("T1", comment({ teamOnly: true }))).toBe("Comment T1 by Ana, team only");
    expect(pinLabel("3", comment({ status: "resolved", priority: "must" }))).toBe(
      "Comment 3 by Ana, resolved, must fix",
    );
  });

  it("ends with the comment's reactions in set order, exact counts and no multiplication sign (W27)", () => {
    const reactions = { love: some(3), hmm: some(1) };
    expect(pinLabel("3", comment({ status: "resolved", priority: "must", reactions }))).toBe(
      "Comment 3 by Ana, resolved, must fix, reactions: Love it 3, Hmm 1",
    );
    expect(pinLabel("3", comment({ reactions: { dislike: some(120), agree: some(2) } }))).toBe(
      "Comment 3 by Ana, reactions: Agree 2, Dislike 120",
    );
  });

  it("adds nothing for no reactions", () => {
    expect(pinLabel("3", comment({ reactions: {} }))).toBe("Comment 3 by Ana");
  });
});
