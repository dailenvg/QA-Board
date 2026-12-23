import { describe, expect, it } from "vitest";
import type { WorkspaceSummary } from "./mood-engine";
import {
  currentSpeech,
  PROJECT_NAME_MAX,
  reactionSpeech,
  shortProjectName,
  squiggySpeech,
} from "./speech";

const summary = (over: Partial<WorkspaceSummary>): WorkspaceSummary => ({
  projects: 1,
  active: 0,
  resolved: 0,
  busiestFolder: null,
  storage: null,
  ...over,
});

describe("squiggySpeech", () => {
  it("names the busiest folder and the total while comments wait", () => {
    const busiestFolder = { id: "a", name: "A", active: 3 };
    expect(squiggySpeech(summary({ active: 5, busiestFolder }))).toEqual({
      kind: "waiting",
      folder: busiestFolder,
      total: 5,
    });
  });

  it("says storage is running out first, as that's why Squiggy is stressed", () => {
    const busiestFolder = { id: "a", name: "A", active: 3 };
    const storage = { level: "near", percent: 86 } as const;
    expect(squiggySpeech(summary({ active: 5, busiestFolder, storage }))).toEqual({
      kind: "storage",
      level: "near",
      percent: 86,
    });
    expect(squiggySpeech(summary({ projects: 0, storage }))).toMatchObject({ kind: "storage" });
  });

  it("praises an all-resolved workspace, and says nothing when there's nothing specific", () => {
    expect(squiggySpeech(summary({ resolved: 1 }))).toEqual({ kind: "resolved" });
    expect(squiggySpeech(summary({}))).toBeNull();
    expect(squiggySpeech(summary({ projects: 0 }))).toBeNull();
  });
});

describe("reactionSpeech", () => {
  it("has a line for each event, with the new project's name", () => {
    expect(reactionSpeech({ type: "signed-in", first: true })).toEqual({
      kind: "signed-in",
      first: true,
    });
    expect(reactionSpeech({ type: "joined", workspace: "Acme Studio" })).toEqual({
      kind: "joined",
      workspace: "Acme Studio",
    });
    expect(reactionSpeech({ type: "comment-resolved" })).toEqual({ kind: "just-resolved" });
    expect(reactionSpeech({ type: "project-created", projectName: "Homepage" })).toEqual({
      kind: "just-created",
      projectName: "Homepage",
    });
    expect(reactionSpeech({ type: "save-failed" })).toEqual({ kind: "save-failed" });
    expect(reactionSpeech({ type: "project-archived" })).toEqual({ kind: "just-archived" });
    expect(reactionSpeech({ type: "stage-changed", stage: "approved" })).toEqual({
      kind: "just-approved",
    });
    expect(
      reactionSpeech({ type: "review-signed-off", name: "Ana", projectName: "Homepage" }),
    ).toEqual({ kind: "just-signed-off", name: "Ana", projectName: "Homepage" });
    expect(reactionSpeech({ type: "imported", partial: false })).toEqual({
      kind: "just-imported",
      partial: false,
    });
    expect(reactionSpeech({ type: "imported", partial: true })).toEqual({
      kind: "just-imported",
      partial: true,
    });
    expect(reactionSpeech({ type: "folder-shared", folderName: "Spring launch" })).toEqual({
      kind: "just-shared-folder",
      folderName: "Spring launch",
    });
  });

  it("links others' new reactions to the comment they're on (U19)", () => {
    expect(
      reactionSpeech({
        type: "reactions-arrived",
        reaction: "love",
        count: 3,
        people: 3,
        subject: "Make the hero bigger",
        projectId: "p1",
        commentId: "c-7",
      }),
    ).toEqual({
      kind: "reactions-arrived",
      reaction: "love",
      count: 3,
      people: 3,
      subject: "Make the hero bigger",
      href: "/p/p1?comment=c-7",
    });
  });

  it("has no line for the viewer's own reactions", () => {
    expect(reactionSpeech({ type: "reaction-added", reaction: "wow" })).toBeNull();
    expect(reactionSpeech({ type: "reaction-removed" })).toBeNull();
  });

  it("has no line for the live site's events: the mood is all (W29)", () => {
    expect(reactionSpeech({ type: "live-fallback" })).toBeNull();
    expect(reactionSpeech({ type: "live-pins-lost" })).toBeNull();
    expect(reactionSpeech({ type: "site-access-saved" })).toBeNull();
  });

  it("mentions Undo only for deletes that have one", () => {
    expect(reactionSpeech({ type: "item-deleted", item: "project" })).toEqual({
      kind: "just-deleted",
      undoable: true,
    });
    expect(reactionSpeech({ type: "item-deleted", item: "comment" })).toEqual({
      kind: "just-deleted",
      undoable: true,
    });
    expect(reactionSpeech({ type: "item-deleted", item: "folder" })).toEqual({
      kind: "just-deleted",
      undoable: false,
    });
  });
});

describe("currentSpeech", () => {
  const waiting = summary({ active: 1, busiestFolder: { id: "a", name: "A", active: 1 } });

  it("says the reaction's line while it lasts, over the workspace's", () => {
    expect(currentSpeech({ type: "comment-resolved" }, waiting)).toEqual({ kind: "just-resolved" });
    expect(currentSpeech({ type: "save-failed" }, null)).toEqual({ kind: "save-failed" });
  });

  it("keeps the workspace's line while the viewer's own reaction plays", () => {
    expect(currentSpeech({ type: "reaction-added", reaction: "love" }, waiting)?.kind).toBe(
      "waiting",
    );
    expect(currentSpeech({ type: "reaction-removed" }, summary({}))).toBeNull();
    expect(currentSpeech({ type: "reaction-added", reaction: "love" }, null)).toBeNull();
  });

  it("falls back to the workspace's line, or nothing", () => {
    expect(currentSpeech(null, waiting)?.kind).toBe("waiting");
    expect(currentSpeech(null, summary({}))).toBeNull();
    expect(currentSpeech(null, null)).toBeNull();
  });
});

describe("shortProjectName", () => {
  it("keeps names up to PROJECT_NAME_MAX characters whole", () => {
    const name = "a".repeat(PROJECT_NAME_MAX);
    expect(shortProjectName(name)).toBe(name);
    expect(shortProjectName("Homepage")).toBe("Homepage");
  });

  it("cuts a longer name at the last space that fits, never mid-word", () => {
    const short = shortProjectName("Landing page for the spring campaign launch");
    expect(short).toBe("Landing page for the spring…");
    expect(short.length).toBeLessThanOrEqual(PROJECT_NAME_MAX);
  });

  it("cuts a single long word where it must", () => {
    const short = shortProjectName("x".repeat(50));
    expect(short).toBe(`${"x".repeat(PROJECT_NAME_MAX - 1)}…`);
  });
});
