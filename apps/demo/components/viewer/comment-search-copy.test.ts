import { describe, expect, it } from "vitest";
import { searchEmptyState, searchStatus, shownOfTotal } from "./comment-search-copy";

describe("searchStatus (U9)", () => {
  it("says how many comments match, in the singular for one", () => {
    expect(searchStatus(0, null)).toBe("No comments match");
    expect(searchStatus(1, null)).toBe("1 comment matches");
    expect(searchStatus(4, null)).toBe("4 comments match");
  });

  it("names the page or breakpoint the scope narrows it to", () => {
    expect(searchStatus(2, " on page 3")).toBe("2 comments match on page 3");
    expect(searchStatus(0, " on Mobile")).toBe("No comments match on Mobile");
  });
});

describe("shownOfTotal (U11)", () => {
  it("counts the tab's comments shown of all of them", () => {
    expect(shownOfTotal(3, 12)).toBe("3 of 12 comments");
    expect(shownOfTotal(0, 1)).toBe("0 of 1 comment");
    expect(shownOfTotal(0, 0)).toBe("0 of 0 comments");
  });
});

describe("searchEmptyState (U10)", () => {
  it("quotes the query when nothing matches, and offers Clear search", () => {
    const state = searchEmptyState({ kind: "none" }, "active", "logo");
    expect(state).toMatchObject({
      title: "No comments match “logo”",
      body: "Check the spelling, or try fewer letters.",
    });
    expect(state.actions.map((action) => [action.label, action.intent])).toEqual([
      ["Clear search", { kind: "clear-search" }],
    ]);
  });

  it("names the other tab and how many match there, keeping the search", () => {
    const state = searchEmptyState({ kind: "other", tab: "resolved", count: 3 }, "active", "logo");
    expect(state.title).toBe("No active comments match “logo”");
    expect(state.body).toBeNull();
    expect(state.actions.map((action) => [action.label, action.variant])).toEqual([
      ["Clear search", "secondary"],
      ["Show 3 in Resolved", "ghost"],
    ]);
    expect(state.actions[1]?.intent).toEqual({ kind: "show-tab", tab: "resolved" });
    expect(
      searchEmptyState({ kind: "other", tab: "active", count: 1 }, "resolved", "x"),
    ).toMatchObject({ title: "No resolved comments match “x”" });
  });

  it("offers Show all when search and a filter together leave nothing", () => {
    const state = searchEmptyState({ kind: "filters" }, "active", "logo");
    expect(state).toMatchObject({
      title: "No comments match your search and filters",
      body: "Try other words, or show every comment.",
    });
    expect(state.actions.map((action) => [action.label, action.intent])).toEqual([
      ["Show all", { kind: "show-all" }],
    ]);
  });

  it("keeps one kind per reason, so typing never replays the state's entrance", () => {
    expect(searchEmptyState({ kind: "none" }, "active", "a").kind).toBe(
      searchEmptyState({ kind: "none" }, "active", "ab").kind,
    );
  });

  it("has no em-dash or double hyphen in any string", () => {
    const states = [
      searchEmptyState({ kind: "none" }, "active", "q"),
      searchEmptyState({ kind: "other", tab: "resolved", count: 2 }, "active", "q"),
      searchEmptyState({ kind: "filters" }, "active", "q"),
    ];
    for (const state of states) {
      const words = [state.title, state.body ?? "", ...state.actions.map((action) => action.label)];
      for (const text of words) expect(text).not.toMatch(/—|--/);
    }
  });
});
