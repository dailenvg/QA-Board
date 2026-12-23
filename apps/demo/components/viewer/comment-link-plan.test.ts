import { describe, expect, it } from "vitest";
import type { Comment } from "@/lib/store/types";
import { LIVE } from "@/test/live-fixture";
import {
  LIVE_LINK_WAIT_MS,
  liveLinkStart,
  liveLinkStep,
  planCommentLink,
  redirectedFrom,
  type LinkedView,
} from "./comment-link-plan";

function comment(id: string, extra: Partial<Comment> = {}): Comment {
  return {
    id,
    projectId: "p1",
    x: 10,
    y: 20,
    body: "Words",
    author: "Ana",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    pageId: "page-1",
    ...extra,
  };
}

const ACTIVE = comment("active");
const RESOLVED = comment("resolved", { status: "resolved", resolvedAt: 2 });
const MUST = comment("must", { priority: "must" });
const PAGE_TWO = comment("page-two", { pageId: "page-2" });
const COMMENTS = [ACTIVE, RESOLVED, MUST, PAGE_TWO];

/** The view a link usually opens on: Active, every priority, no draft, all in scope. */
const VIEW: LinkedView = {
  tab: "active",
  filter: "all",
  reaction: "any",
  draftSurfaceKey: null,
  scoped: COMMENTS,
  searched: null,
  peopleShown: null,
};

const NOTHING_TO_WIDEN = {
  found: true,
  tab: null,
  showAllPriorities: false,
  showAllReactions: false,
  clearSearch: false,
  showEveryone: false,
  showAllScope: false,
  keepStage: false,
};

describe("planCommentLink", () => {
  it("shows everyone's comments only when Mentions me hides the linked one", () => {
    const view = { ...VIEW, peopleShown: [MUST] };
    expect(planCommentLink("active", COMMENTS, view)).toMatchObject({ showEveryone: true });
    expect(planCommentLink("must", COMMENTS, view)).toMatchObject({ showEveryone: false });
  });

  it("finds a comment already shown and widens nothing", () => {
    expect(planCommentLink("active", COMMENTS, VIEW)).toEqual({
      ...NOTHING_TO_WIDEN,
      id: "active",
    });
  });

  it("says not found for an id that isn't among the comments this viewer sees", () => {
    expect(planCommentLink("deleted", COMMENTS, VIEW)).toEqual({ found: false });
    expect(planCommentLink("active", [], VIEW)).toEqual({ found: false });
  });

  it("switches to Resolved only for a resolved comment on the Active tab", () => {
    expect(planCommentLink("resolved", COMMENTS, VIEW)).toMatchObject({ tab: "resolved" });
    expect(planCommentLink("resolved", COMMENTS, { ...VIEW, tab: "resolved" })).toMatchObject({
      tab: null,
    });
  });

  it("switches back to Active for an active comment on the Resolved tab", () => {
    expect(planCommentLink("active", COMMENTS, { ...VIEW, tab: "resolved" })).toMatchObject({
      tab: "active",
    });
  });

  it("shows every comment only when Needs thought hides the linked one", () => {
    expect(planCommentLink("active", COMMENTS, { ...VIEW, reaction: "hmm" })).toMatchObject({
      showAllReactions: true,
    });
    const reacted = comment("reacted", {
      reactions: { hmm: { count: 1, actors: [{ name: "Ana" }], mine: false } },
    });
    expect(planCommentLink("reacted", [reacted], { ...VIEW, reaction: "hmm" })).toMatchObject({
      showAllReactions: false,
    });
    expect(planCommentLink("active", COMMENTS, VIEW)).toMatchObject({ showAllReactions: false });
  });

  it("shows every priority only when the filter hides the comment", () => {
    expect(planCommentLink("active", COMMENTS, { ...VIEW, filter: "must" })).toMatchObject({
      showAllPriorities: true,
    });
    expect(planCommentLink("must", COMMENTS, { ...VIEW, filter: "must" })).toMatchObject({
      showAllPriorities: false,
    });
    expect(planCommentLink("active", COMMENTS, { ...VIEW, filter: "none" })).toMatchObject({
      showAllPriorities: false,
    });
  });

  it("clears a search only when it hides the comment", () => {
    expect(planCommentLink("must", COMMENTS, { ...VIEW, searched: [ACTIVE] })).toMatchObject({
      clearSearch: true,
    });
    expect(planCommentLink("must", COMMENTS, { ...VIEW, searched: [MUST] })).toMatchObject({
      clearSearch: false,
    });
    // A search that finds nothing hides everything.
    expect(planCommentLink("must", COMMENTS, { ...VIEW, searched: [] })).toMatchObject({
      clearSearch: true,
    });
  });

  it("brings another page's comment onto the stage, leaving the scope to follow it", () => {
    const view = { ...VIEW, scoped: [ACTIVE] };
    expect(planCommentLink("page-two", COMMENTS, view)).toEqual({
      ...NOTHING_TO_WIDEN,
      id: "page-two",
    });
  });

  it("keeps a restored draft's stage, widening the scope when it hides the comment", () => {
    const view = { ...VIEW, draftSurfaceKey: "page:page-1", scoped: [ACTIVE, RESOLVED, MUST] };
    expect(planCommentLink("page-two", COMMENTS, view)).toMatchObject({
      keepStage: true,
      showAllScope: true,
    });
    expect(planCommentLink("page-two", COMMENTS, { ...view, scoped: COMMENTS })).toMatchObject({
      keepStage: true,
      showAllScope: false,
    });
  });

  it("opens as usual when the comment is on the draft's own surface", () => {
    const view = { ...VIEW, draftSurfaceKey: "page:page-1" };
    expect(planCommentLink("active", COMMENTS, view)).toMatchObject({ keepStage: false });
  });

  it("widens several things at once when several hide it", () => {
    const resolvedMust = comment("both", { status: "resolved", priority: "must" });
    const view = { ...VIEW, filter: "nit" as const, scoped: [], peopleShown: [] };
    expect(planCommentLink("both", [resolvedMust], view)).toEqual({
      found: true,
      id: "both",
      tab: "resolved",
      showAllPriorities: true,
      showAllReactions: false,
      clearSearch: false,
      showEveryone: true,
      showAllScope: false,
      keepStage: false,
    });
  });
});

describe("liveLinkStart (S12)", () => {
  const onLive = comment("on-live", { pageId: undefined, live: LIVE });

  it("waits for a live comment's pin while the live site can show", () => {
    expect(liveLinkStart(onLive, { available: true })).toBe("wait");
  });

  it("goes to the card and its chip at once with the live site unavailable, or off", () => {
    expect(liveLinkStart(onLive, { available: false })).toBe("card");
    expect(liveLinkStart(onLive, null)).toBe("card");
  });

  it("leaves a comment on any other surface to the usual path", () => {
    expect(liveLinkStart(ACTIVE, { available: true })).toBeNull();
  });
});

describe("liveLinkStep (S12)", () => {
  const step = (progress: Partial<Parameters<typeof liveLinkStep>[0]>) =>
    liveLinkStep({ shown: false, elapsed: 0, available: true, redirected: false, ...progress });

  it("opens once the pin is drawn on its element and in view", () => {
    expect(step({ shown: true, elapsed: 10 })).toBe("open");
  });

  it("waits while the pin is on its way", () => {
    expect(step({})).toBe("wait");
    expect(step({ elapsed: LIVE_LINK_WAIT_MS - 1 })).toBe("wait");
  });

  it("gives up after 8 s, to the card and its chip", () => {
    expect(LIVE_LINK_WAIT_MS).toBe(8_000);
    expect(step({ elapsed: LIVE_LINK_WAIT_MS })).toBe("give-up");
  });

  it("gives up at once when the live site stops being available", () => {
    expect(step({ available: false })).toBe("give-up");
  });

  it("gives up at once when the site redirected away from the comment's page", () => {
    expect(step({ redirected: true })).toBe("give-up");
  });
});

describe("redirectedFrom (S12)", () => {
  it("is a redirect when the site, taken to the comment's page, landed on another", () => {
    expect(redirectedFrom("/old", { asked: "/old", landed: "/new" })).toBe(true);
  });

  it("isn't one when the site landed on the comment's page, a slash or utm key aside", () => {
    expect(
      redirectedFrom("/pricing", { asked: "/pricing/", landed: "/pricing?utm_source=x" }),
    ).toBe(false);
  });

  it("isn't one before the site has landed, or after a card asked for another page", () => {
    expect(redirectedFrom("/old", null)).toBe(false);
    expect(redirectedFrom("/old", { asked: "/other", landed: "/new" })).toBe(false);
  });
});
