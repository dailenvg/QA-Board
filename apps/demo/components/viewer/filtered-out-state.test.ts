import { describe, expect, it } from "vitest";
import type { Comment } from "@/lib/store/types";
import { filteredOutState } from "./filtered-out-state";

const comment = (id: string, status: Comment["status"] = "active"): Comment => ({
  id,
  projectId: "p1",
  x: 1,
  y: 1,
  body: "Hi",
  author: "Ana",
  status,
  createdAt: 1,
  updatedAt: 1,
});

const SCOPED = [comment("a"), comment("b"), comment("r", "resolved")];

describe("why a filtered tab is empty (U22, §8.2)", () => {
  it("names Mentions me when it alone hid the tab's comments", () => {
    expect(filteredOutState("active", SCOPED, [], "all", "mentions", "any")).toMatchObject({
      title: "No mentions of you here",
      body: "Change the filter to see the rest.",
      actions: [{ label: "Show all" }],
    });
  });

  it("names Assigned to me when it alone hid the tab's comments", () => {
    expect(filteredOutState("active", SCOPED, [], "all", "assigned", "any")).toMatchObject({
      kind: "people-assigned",
      title: "No comments assigned to you here",
      actions: [{ label: "Show all" }],
    });
    expect(filteredOutState("resolved", SCOPED, [], "all", "assigned", "any")).toMatchObject({
      title: "No comments assigned to you here",
    });
  });

  it("gives one title for both when People and priority are on together", () => {
    expect(filteredOutState("active", SCOPED, [], "must", "mentions", "any")).toMatchObject({
      title: "No comments match these filters",
      body: "Change the filters to see the rest.",
      actions: [{ label: "Show all" }],
    });
  });

  it("keeps the priority filter's own title when it's on alone", () => {
    expect(filteredOutState("active", SCOPED, [], "must", "everyone", "any")).toMatchObject({
      title: "No Must fix comments here",
    });
  });

  it("names Needs thought when the Reactions filter alone hid the tab's comments (W25)", () => {
    expect(filteredOutState("active", SCOPED, [], "all", "everyone", "hmm")).toMatchObject({
      kind: "reaction",
      title: "No comments need thought here",
      body: "Change the filter to see the rest.",
      actions: [{ label: "Show all" }],
    });
  });

  it("gives the shared title when Needs thought joins People or priority (FILTERS_HIDE_ALL)", () => {
    for (const [priority, people] of [
      ["must", "everyone"],
      ["all", "mentions"],
      ["must", "assigned"],
    ] as const) {
      expect(filteredOutState("active", SCOPED, [], priority, people, "hmm")).toMatchObject({
        kind: "filters",
        title: "No comments match these filters",
        body: "Change the filters to see the rest.",
        actions: [{ label: "Show all" }],
      });
    }
  });

  it("says nothing when Needs thought hid nothing on the tab", () => {
    expect(filteredOutState("resolved", SCOPED, [SCOPED[2]!], "all", "everyone", "hmm")).toBeNull();
  });

  it("says nothing when the filters hid nothing on the tab: the usual empty state", () => {
    expect(filteredOutState("resolved", SCOPED, [SCOPED[2]!], "all", "mentions", "any")).toBeNull();
    expect(filteredOutState("active", [], [], "must", "mentions", "any")).toBeNull();
    expect(filteredOutState("active", SCOPED, SCOPED, "all", "everyone", "any")).toBeNull();
  });
});
