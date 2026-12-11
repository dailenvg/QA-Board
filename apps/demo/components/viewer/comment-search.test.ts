import { describe, expect, it } from "vitest";
import { foldQuery } from "@/lib/store/search";
import { countComments } from "@/lib/store/status";
import type { Comment, Reply } from "@/lib/store/types";
import {
  bySearch,
  matchComment,
  narrowComments,
  replyOnlyMatches,
  searchComments,
  searchEmpty,
} from "./comment-search";

function comment(id: string, extra: Partial<Comment> = {}): Comment {
  return {
    id,
    projectId: "p-1",
    x: 10,
    y: 20,
    body: "Words",
    author: "Ana",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function reply(id: string, commentId: string, extra: Partial<Reply> = {}): Reply {
  return { id, projectId: "p-1", commentId, body: "Sure.", author: "Ben", createdAt: 2, ...extra };
}

const needle = foldQuery;

describe("matchComment", () => {
  it("marks every match in the words, ignoring case and accents", () => {
    const match = matchComment(
      comment("c", { body: "Logo too small. The LOGO's colour, and the lógo again." }),
      [],
      needle("logo"),
    );
    expect(match?.body).toEqual([
      { start: 0, end: 4 },
      { start: 20, end: 24 },
      { start: 43, end: 47 },
    ]);
    expect(match?.author).toEqual([]);
    expect(match?.replies).toEqual([]);
  });

  it("finds the author, accents folded either way", () => {
    expect(matchComment(comment("c", { author: "Zoë Brontë" }), [], needle("zoe"))).toEqual({
      body: [],
      author: [{ start: 0, end: 3 }],
      replies: [],
    });
    expect(matchComment(comment("c", { author: "Zoe" }), [], needle("Zoë"))?.author).toEqual([
      { start: 0, end: 3 },
    ]);
  });

  it("finds replies by their words or their author, and names only the replies that match", () => {
    const replies = [
      reply("r-1", "c", { body: "Fixed the header." }),
      reply("r-2", "c", { body: "Thanks", author: "Héctor" }),
      reply("r-3", "c", { body: "Nothing here" }),
    ];
    const match = matchComment(comment("c"), replies, needle("hec"));
    expect(match).toEqual({
      body: [],
      author: [],
      replies: [{ replyId: "r-2", body: [], author: [{ start: 0, end: 3 }] }],
    });
    expect(matchComment(comment("c"), replies, needle("header"))?.replies).toEqual([
      { replyId: "r-1", body: [{ start: 10, end: 16 }], author: [] },
    ]);
  });

  it("finds a mention as words, with or without its @", () => {
    const words = comment("c", { body: "Can @Dana check this?" });
    expect(matchComment(words, [], needle("@dana"))?.body).toEqual([{ start: 4, end: 9 }]);
    expect(matchComment(words, [], needle("Dana"))?.body).toEqual([{ start: 5, end: 9 }]);
  });

  it("is null when nothing matches, or for an empty query", () => {
    expect(matchComment(comment("c"), [reply("r-1", "c")], needle("logo"))).toBeNull();
    expect(matchComment(comment("c"), [], needle("   "))).toBeNull();
  });
});

describe("searchComments", () => {
  const COMMENTS = [
    comment("a", { body: "The logo is blurry." }),
    comment("b", { body: "Footer wraps." }),
    comment("c", { body: "Hero image." }),
  ];
  const REPLIES = new Map([["c", [reply("r-1", "c", { body: "Swap the logo here too." })]]]);
  const repliesOf = (id: string) => REPLIES.get(id);

  it("finds the comments that match themselves or through a reply", () => {
    const matches = searchComments(COMMENTS, repliesOf, needle("logo"));
    expect([...(matches?.keys() ?? [])]).toEqual(["a", "c"]);
  });

  it("is null without a query, so nothing is hidden", () => {
    expect(searchComments(COMMENTS, repliesOf, "")).toBeNull();
    expect(bySearch(COMMENTS, null)).toBe(COMMENTS);
  });

  it("finds nothing for a query that matches nowhere", () => {
    const matches = searchComments(COMMENTS, repliesOf, needle("sidebar"));
    expect(matches?.size).toBe(0);
    expect(bySearch(COMMENTS, matches)).toEqual([]);
  });

  it("counts a reply-only match, and nothing once the comment matches itself", () => {
    const matches = searchComments(COMMENTS, repliesOf, needle("logo"));
    expect(replyOnlyMatches(matches?.get("c"))).toBe(1);
    expect(replyOnlyMatches(matches?.get("a"))).toBe(0);
    expect(replyOnlyMatches(undefined)).toBe(0);
    const both = searchComments([comment("c", { body: "Logo" })], repliesOf, needle("logo"))?.get(
      "c",
    );
    expect(both?.replies).toHaveLength(1);
    expect(replyOnlyMatches(both)).toBe(0);
  });
});

describe("narrowComments: search, then priority, after the scope (A18, D38)", () => {
  const PAGE_ONE = [
    comment("logo-must", { body: "Logo", priority: "must", pageId: "p1" }),
    comment("logo-none", { body: "Logo again", pageId: "p1" }),
    comment("logo-resolved", { body: "Old logo", status: "resolved", pageId: "p1" }),
    comment("footer-must", { body: "Footer", priority: "must", pageId: "p1" }),
  ];
  const PAGE_TWO = [comment("logo-page-two", { body: "Logo", priority: "must", pageId: "p2" })];
  const ALL = [...PAGE_ONE, ...PAGE_TWO];
  const matches = searchComments(ALL, () => [], needle("logo"));
  const ids = (list: readonly Comment[]) => list.map((entry) => entry.id);

  it("keeps only what both the search and the priority filter show", () => {
    expect(ids(narrowComments(PAGE_ONE, matches, null, "must", "any"))).toEqual(["logo-must"]);
    expect(ids(narrowComments(PAGE_ONE, matches, null, "none", "any"))).toEqual([
      "logo-none",
      "logo-resolved",
    ]);
    expect(ids(narrowComments(PAGE_ONE, null, null, "must", "any"))).toEqual([
      "logo-must",
      "footer-must",
    ]);
    expect(narrowComments(PAGE_ONE, null, null, "all", "any")).toBe(PAGE_ONE);
  });

  it("narrows by People between the search and the priority filter (D30, D38)", () => {
    const mine = (comment: Comment) => comment.id !== "logo-none";
    expect(ids(narrowComments(PAGE_ONE, matches, mine, "all", "any"))).toEqual([
      "logo-must",
      "logo-resolved",
    ]);
    expect(ids(narrowComments(PAGE_ONE, matches, mine, "must", "any"))).toEqual(["logo-must"]);
    expect(ids(narrowComments(PAGE_ONE, null, mine, "none", "any"))).toEqual(["logo-resolved"]);
  });

  it("narrows by Needs thought with the search, People and priority together (D22)", () => {
    const hmm: Comment["reactions"] = {
      hmm: { count: 1, actors: [{ name: "Cleo" }], mine: false },
    };
    const reacted = [
      comment("logo-must", { body: "Logo", priority: "must", reactions: hmm }),
      comment("logo-none", { body: "Logo again", reactions: hmm }),
      comment("logo-bare", { body: "Logo bare", priority: "must" }),
      comment("footer-hmm", { body: "Footer", reactions: hmm }),
    ];
    const found = searchComments(reacted, () => [], needle("logo"));
    expect(ids(narrowComments(reacted, null, null, "all", "hmm"))).toEqual([
      "logo-must",
      "logo-none",
      "footer-hmm",
    ]);
    expect(ids(narrowComments(reacted, found, null, "all", "hmm"))).toEqual([
      "logo-must",
      "logo-none",
    ]);
    expect(ids(narrowComments(reacted, found, null, "must", "hmm"))).toEqual(["logo-must"]);
    const notNone = (entry: Comment) => entry.id !== "logo-must";
    expect(ids(narrowComments(reacted, found, notNone, "all", "hmm"))).toEqual(["logo-none"]);
    expect(narrowComments(reacted, null, null, "all", "any")).toBe(reacted);
  });

  it("counts tabs under Needs thought as the list does, so pins and counts agree", () => {
    const hmm: Comment["reactions"] = {
      hmm: { count: 1, actors: [{ name: "Cleo" }], mine: false },
    };
    const list = [
      comment("a", { reactions: hmm }),
      comment("b"),
      comment("c", { status: "resolved", reactions: hmm }),
    ];
    expect(countComments(narrowComments(list, null, null, "all", "hmm"))).toEqual({
      active: 1,
      resolved: 1,
    });
  });

  it("never brings back what the scope left out", () => {
    expect(ids(narrowComments(PAGE_ONE, matches, null, "all", "any"))).not.toContain(
      "logo-page-two",
    );
  });

  it("gives tab counts that agree with the list", () => {
    expect(countComments(narrowComments(PAGE_ONE, matches, null, "all", "any"))).toEqual({
      active: 2,
      resolved: 1,
    });
    expect(countComments(narrowComments(PAGE_ONE, matches, null, "must", "any"))).toEqual({
      active: 1,
      resolved: 0,
    });
  });
});

describe("searchEmpty (U10)", () => {
  const counts = (active: number, resolved: number) => ({ active, resolved });

  it("says nothing matches on either tab", () => {
    expect(searchEmpty("active", counts(0, 0), counts(0, 0), false)).toEqual({ kind: "none" });
  });

  it("names the other tab's matches", () => {
    expect(searchEmpty("active", counts(0, 3), counts(0, 3), false)).toEqual({
      kind: "other",
      tab: "resolved",
      count: 3,
    });
    expect(searchEmpty("resolved", counts(1, 0), counts(1, 0), true)).toEqual({
      kind: "other",
      tab: "active",
      count: 1,
    });
  });

  it("blames the filters when they hide this tab's matches, before offering the other tab", () => {
    expect(searchEmpty("active", counts(2, 1), counts(0, 1), true)).toEqual({ kind: "filters" });
  });

  it("blames the filters when they hide the other tab's matches too", () => {
    expect(searchEmpty("active", counts(0, 2), counts(0, 0), true)).toEqual({ kind: "filters" });
  });
});
