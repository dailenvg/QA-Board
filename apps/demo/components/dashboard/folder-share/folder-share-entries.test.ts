import { describe, expect, it } from "vitest";
import type { FolderLinkEntry, FolderLinkPending } from "@/lib/workspace/types";
import {
  entryIdsShown,
  focusAfterLeaving,
  listedEntries,
  notOnLinkCount,
  onLinkCount,
  type EntryOverlay,
} from "./folder-share-entries";

function entry(projectId: string): FolderLinkEntry {
  return {
    projectId,
    shareId: `s-${projectId}`,
    closure: "open",
    reviewEndsAt: null,
    hasPassword: false,
    signOff: null,
  };
}

const nameOf = (id: string) => id;
const ENTRIES = [entry("C"), entry("A"), entry("B")];

describe("the rows on the link", () => {
  it("are listed by name, and a removed row stays in place after a read drops it", () => {
    const overlay: EntryOverlay = new Map([
      ["B", { entry: entry("B"), state: { kind: "removed", shareId: "s-B2" } }],
    ]);
    const fresh = ENTRIES.filter((item) => item.projectId !== "B");
    const listed = listedEntries(fresh, overlay, nameOf);
    expect(listed.map((row) => [row.entry.projectId, row.state.kind])).toEqual([
      ["A", "on"],
      ["B", "removed"],
      ["C", "on"],
    ]);
    expect(onLinkCount(listed)).toBe(2);
    expect(entryIdsShown(listed)).toEqual(["A", "C"]);
  });

  it("count a removed project once under Not on the link yet", () => {
    const overlay: EntryOverlay = new Map([
      ["B", { entry: entry("B"), state: { kind: "removed", shareId: "s-B" } }],
    ]);
    const pending: FolderLinkPending[] = [
      { projectId: "B", reason: "unlinked" },
      { projectId: "D", reason: "unlinked" },
    ];
    expect(notOnLinkCount(pending, overlay)).toBe(2);
  });
});

describe("focus when a row leaves", () => {
  const listed = listedEntries(ENTRIES, new Map(), nameOf);

  it("goes to the next row, else the previous one, else the disclosure", () => {
    expect(focusAfterLeaving(listed, "A")).toBe("B");
    expect(focusAfterLeaving(listed, "C")).toBe("B");
    expect(focusAfterLeaving(listedEntries([entry("A")], new Map(), nameOf), "A")).toBeNull();
  });
});
