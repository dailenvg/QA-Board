import { describe, expect, it } from "vitest";
import type { FolderEntryOutcome } from "../workspace/types";
import {
  retryTasks,
  runLinking,
  type LinkSteps,
  type LinkTask,
  type RowState,
  type StepResult,
} from "./folder-link-runner";

/** Steps that log what reached the server, answering from `answers` (ok by default). */
function fakeSteps(
  answers: {
    link?: (projectId: string) => StepResult<string>;
    sync?: (projectId: string) => StepResult<null>;
    outcome?: (projectId: string) => FolderEntryOutcome;
  } = {},
) {
  const log: string[] = [];
  const steps: LinkSteps = {
    link: (projectId) => {
      log.push(`link ${projectId}`);
      return Promise.resolve(answers.link?.(projectId) ?? { ok: true, value: `s-${projectId}` });
    },
    sync: (projectId) => {
      log.push(`upload ${projectId}`);
      return Promise.resolve(answers.sync?.(projectId) ?? { ok: true, value: null });
    },
    add: (entries) => {
      log.push(`add ${entries.map((entry) => `${entry.projectId}@${entry.shareId}`).join(",")}`);
      return Promise.resolve({
        ok: true,
        value: new Map(
          entries.map((entry) => [entry.projectId, answers.outcome?.(entry.projectId) ?? "added"]),
        ),
      });
    },
  };
  return { log, steps };
}

/** Runs `tasks`, keeping each row's latest state; `stopAfter` stops once that many are done. */
async function run(tasks: LinkTask[], steps: LinkSteps, stopAfter = Infinity) {
  const rows = new Map<string, RowState>();
  let finished = 0;
  const result = await runLinking(tasks, steps, {
    onRow: (projectId, state) => {
      rows.set(projectId, state);
      if (state.kind === "added" || state.kind === "failed") finished += 1;
    },
    stopped: () => finished >= stopAfter,
  });
  return { rows, ...result };
}

const link = (projectId: string): LinkTask => ({ projectId, step: "link" });

describe("putting projects on a folder link", () => {
  it("adds a project only after its link is made and its images are uploaded", async () => {
    const { log, steps } = fakeSteps();
    const { rows } = await run([link("p1"), link("p2")], steps);
    expect(log).toEqual([
      "link p1",
      "upload p1",
      "add p1@s-p1",
      "link p2",
      "upload p2",
      "add p2@s-p2",
    ]);
    expect(rows.get("p1")).toEqual({ kind: "added" });
    expect(rows.get("p2")).toEqual({ kind: "added" });
  });

  it("adds the already-shared ones first, in one request, with the share each was seen with", async () => {
    const { log, steps } = fakeSteps();
    await run(
      [
        link("p1"),
        { projectId: "p2", step: "add", shareId: "seen" },
        { projectId: "p3", step: "add", shareId: "x" },
      ],
      steps,
    );
    expect(log).toEqual(["add p2@seen,p3@x", "link p1", "upload p1", "add p1@s-p1"]);
  });

  it("never adds a project whose upload failed, and keeps going with the rest", async () => {
    const { log, steps } = fakeSteps({
      sync: (projectId) =>
        projectId === "p1" ? { ok: false, reason: "upload" } : { ok: true, value: null },
    });
    const { rows } = await run([link("p1"), link("p2")], steps);
    expect(log).not.toContain("add p1@s-p1");
    expect(log).toContain("add p2@s-p2");
    expect(rows.get("p1")).toEqual({
      kind: "failed",
      reason: "upload",
      retry: { projectId: "p1", step: "sync", shareId: "s-p1" },
    });
  });

  it("Try again resumes a failed upload, then adds: it never makes a second link", async () => {
    let uploads = 0;
    const { log, steps } = fakeSteps({
      sync: () => (uploads++ === 0 ? { ok: false, reason: "upload" } : { ok: true, value: null }),
    });
    const first = await run([link("p1")], steps);
    log.length = 0;
    const again = await run(retryTasks(first.rows), steps);
    expect(log).toEqual(["upload p1", "add p1@s-p1"]);
    expect(again.rows.get("p1")).toEqual({ kind: "added" });
  });

  it("Stop finishes the project on its way and leaves the rest waiting, never linked", async () => {
    const { log, steps } = fakeSteps();
    const { rows, stopped } = await run([link("p1"), link("p2"), link("p3")], steps, 1);
    expect(stopped).toBe(true);
    expect(log).toEqual(["link p1", "upload p1", "add p1@s-p1"]);
    expect(rows.get("p2")).toEqual({ kind: "waiting" });
    expect(rows.get("p3")).toEqual({ kind: "waiting" });
  });

  it("links nothing it wasn't given: an unticked project gets no link", async () => {
    const { log, steps } = fakeSteps();
    const { rows } = await run([link("p1")], steps);
    expect(log.filter((entry) => entry.includes("p2"))).toEqual([]);
    expect(rows.has("p2")).toBe(false);
  });

  it("never retries a changed link, and makes a new link for a revoked one", async () => {
    const outcomes: Record<string, FolderEntryOutcome> = {
      p1: "link-replaced",
      p2: "unlinked",
      p3: "not-in-folder",
    };
    const { steps } = fakeSteps({ outcome: (projectId) => outcomes[projectId] ?? "added" });
    const { rows } = await run(
      ["p1", "p2", "p3"].map((projectId) => ({ projectId, step: "add" as const, shareId: "seen" })),
      steps,
    );
    expect(rows.get("p1")).toEqual({ kind: "failed", reason: "link-replaced", retry: null });
    expect(retryTasks(rows)).toEqual([
      { projectId: "p2", step: "link" },
      { projectId: "p3", step: "add", shareId: "seen" },
    ]);
  });

  it("keeps a failed add's share for Try again, without linking or uploading again", async () => {
    const { steps } = fakeSteps();
    const failing: LinkSteps = {
      ...steps,
      add: () => Promise.resolve({ ok: false, reason: "offline" }),
    };
    const { rows } = await run([link("p1")], failing);
    expect(retryTasks(rows)).toEqual([{ projectId: "p1", step: "add", shareId: "s-p1" }]);
  });
});
