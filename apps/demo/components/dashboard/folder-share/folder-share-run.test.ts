import { describe, expect, it } from "vitest";
import type { RowState } from "@/lib/share-client/folder-link-runner";
import type { FolderLinkEntry } from "@/lib/workspace/types";
import { removedRow, settleRun, ticksAfterChange, undoBody } from "./folder-share-run";

const replaced: RowState = { kind: "failed", reason: "link-replaced", retry: null };
const offline: RowState = {
  kind: "failed",
  reason: "offline",
  retry: { projectId: "C", step: "add", shareId: "s-C" },
};

describe("a run once it's over", () => {
  const rows = new Map<string, RowState>([
    ["A", { kind: "added" }],
    ["B", replaced],
    ["C", offline],
  ]);

  it("keeps an Add whose link changed on the Add view, that row unticked and never retried", () => {
    const pending = new Set(["B", "C", "D"]);
    const settled = settleRun(rows, { direct: true, pending });
    expect(settled.stayOnAdd).toBe(true);
    expect(settled.changed).toEqual(["B"]);
    expect(settled.added).toBe(1);
    expect([...settled.failures.keys()]).toEqual(["C"]);
    expect([...ticksAfterChange(new Set(["A", "B", "C", "D"]), pending, settled.changed)]).toEqual([
      "C",
      "D",
    ]);
  });

  it("goes to the link after linking, its failures listed there", () => {
    const settled = settleRun(rows, { direct: false, pending: new Set() });
    expect(settled.stayOnAdd).toBe(false);
    expect(settled.changed).toEqual(["B"]);
    expect([...settled.failures.keys()]).toEqual(["B", "C"]);
  });

  it("shows the Add view's other failures there, unticked, to try again", () => {
    const pending = new Set(["B", "C"]);
    const settled = settleRun(rows, { direct: true, pending });
    expect(settled.stayOnAdd).toBe(true);
    expect(settled.failures.get("C")).toEqual(offline);
    const unticked = [...settled.changed, ...settled.failures.keys()];
    expect([...ticksAfterChange(new Set(["B", "C"]), pending, unticked)]).toEqual([]);
  });

  it("says a refused Add with the REFUSED alert on the Add view, never as a failed row", () => {
    const refused: RowState = { kind: "failed", reason: "refused", retry: null };
    const answered = new Map<string, RowState>([
      ["A", refused],
      ["C", offline],
    ]);
    const settled = settleRun(answered, { direct: true, pending: new Set(["A", "C"]) });
    expect(settled.refused).toBe(true);
    expect(settled.stayOnAdd).toBe(true);
    expect([...settled.failures.keys()]).toEqual(["C"]);
    // Even when the read after it failed.
    expect(settleRun(answered, { direct: true, pending: null }).stayOnAdd).toBe(true);
  });

  it("leaves a refused link to View 3 after linking, where its row says why", () => {
    const refused: RowState = { kind: "failed", reason: "refused", retry: null };
    const settled = settleRun(new Map([["A", refused]]), { direct: false, pending: new Set() });
    expect(settled.refused).toBe(false);
    expect([...settled.failures.keys()]).toEqual(["A"]);
  });

  it("goes to the link when the read after it failed", () => {
    expect(settleRun(rows, { direct: true, pending: null }).stayOnAdd).toBe(false);
  });
});

describe("Remove and Undo", () => {
  const entry: FolderLinkEntry = {
    projectId: "A",
    shareId: "s-listed",
    closure: "open",
    reviewEndsAt: null,
    hasPassword: false,
    signOff: null,
  };

  it("Undo sends back the pair the DELETE answered", () => {
    const row = removedRow(entry, { ok: true, value: { shareId: "s-answered" } });
    expect(row).toEqual({ kind: "removed", shareId: "s-answered" });
    if (row.kind !== "removed") throw new Error("expected removed");
    expect(undoBody(entry.projectId, row.shareId)).toEqual({
      entries: [{ projectId: "A", shareId: "s-answered" }],
    });
  });

  it("takes a project another tab removed as removed, with the share it was listed with", () => {
    expect(removedRow(entry, { ok: false, status: 404 })).toEqual({
      kind: "removed",
      shareId: "s-listed",
    });
  });

  it("leaves a failed Remove on the link, saying so", () => {
    expect(removedRow(entry, { ok: false, status: 503 })).toEqual({ kind: "on", failed: true });
  });
});
