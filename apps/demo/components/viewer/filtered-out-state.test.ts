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
    expect(filteredOutState("active", SCOPED, [], "all", "mentions")).toMatchObject({
      title: "No mentions of you here",
      body: "Change the filter to see the rest.",
      actions: [{ label: "Show all" }],
    });
  });

  it("names Assigned to me when it alone hid the tab's comments", () => {
    expect(filteredOutState("active", SCOPED, [], "all", "assigned")).toMatchObject({
      kind: "people-assigned",
      title: "No comments assigned to you here",
      actions: [{ label: "Show all" }],
    });
    expect(filteredOutState("resolved", SCOPED, [], "all", "assigned")).toMatchObject({
      title: "No comments assigned to you here",
    });
  });

  it("gives one title for both when People and priority are on together", () => {
    expect(filteredOutState("active", SCOPED, [], "must", "mentions")).toMatchObject({
      title: "No comments match these filters",
      body: "Change the filters to see the rest.",
      actions: [{ label: "Show all" }],
    });
  });

  it("keeps the priority filter's own title when it's on alone", () => {
    expect(filteredOutState("active", SCOPED, [], "must", "everyone")).toMatchObject({
      title: "No Must fix comments here",
    });
  });

  it("says nothing when the filters hid nothing on the tab: the usual empty state", () => {
    expect(filteredOutState("resolved", SCOPED, [SCOPED[2]!], "all", "mentions")).toBeNull();
    expect(filteredOutState("active", [], [], "must", "mentions")).toBeNull();
    expect(filteredOutState("active", SCOPED, SCOPED, "all", "everyone")).toBeNull();
  });
});
