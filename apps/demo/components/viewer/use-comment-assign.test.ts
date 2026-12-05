import { describe, expect, it, vi } from "vitest";
import type { Result } from "@/lib/store/store";
import type { Comment } from "@/lib/store/types";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { NOT_A_MEMBER, SAVE_FAILED } from "@/lib/workspace-client/mutations";
import { PEOPLE } from "@/test/viewer-people";
import type { ToastInput } from "../ui/ToastProvider";
import { assignments, DIALOG_ERRORS } from "./use-comment-assign";

const COMMENT: Comment = {
  id: "c-1",
  projectId: "p-1",
  x: 10,
  y: 20,
  body: "Hi",
  author: "Ana",
  status: "active",
  createdAt: 1_000,
  updatedAt: 1_000,
};

const settled = () => new Promise((done) => setTimeout(done, 0));

/**
 * Assignments over a store holding `comment` that assigns it at once and puts it back when the
 * backend answers `results` (one each call, then success), as the workspace's does; the toasts
 * raised. Ben is the viewer (`PEOPLE`).
 */
function setup(results: Result[] = [], comment: Comment = COMMENT) {
  let current = comment;
  const setCommentAssignee = vi.fn((_id: string, to: string | null) => {
    const before = current;
    const { assignee: _was, ...rest } = current;
    current = to ? { ...rest, assignee: to } : rest;
    const result = results.shift() ?? { ok: true, value: undefined };
    if (!result.ok) current = before;
    return Promise.resolve(result);
  });
  const backend = { setCommentAssignee } as unknown as ViewerBackend;
  const toasts: ToastInput[] = [];
  const assigning = assignments({
    backend,
    toast: (toast) => toasts.push(toast),
    numberOf: () => "T2",
    commentOf: () => current,
    peopleNow: () => PEOPLE,
  });
  return { assigning, toasts, setCommentAssignee, now: () => current };
}

describe("assignments (U18, §8.5)", () => {
  it("says an assignment at once, naming the person or you, with Undo, which puts it back quietly", async () => {
    const { assigning, toasts, setCommentAssignee, now } = setup();
    assigning.assign(COMMENT, "k-cleo");
    expect(setCommentAssignee).toHaveBeenCalledWith("c-1", "k-cleo", false);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({
      message: "Comment T2 assigned to Cleo Park",
      action: { label: "Undo" },
    });
    await settled();
    toasts[0]?.action?.onAction();
    // An Undo is a restore: the server emails nobody about it (D34).
    expect(setCommentAssignee).toHaveBeenLastCalledWith("c-1", null, true);
    await settled();
    expect(now()).not.toHaveProperty("assignee");
    expect(toasts).toHaveLength(1);

    assigning.assign(now(), "k-ben");
    expect(toasts[1]?.message).toBe("Comment T2 assigned to you");
    await settled();
    assigning.assign(now(), null);
    expect(toasts[2]?.message).toBe("Comment T2 unassigned");
  });

  it("puts a reassigned comment back to whoever had it before on Undo", async () => {
    const { assigning, toasts, setCommentAssignee, now } = setup([], {
      ...COMMENT,
      assignee: "k-ana",
    });
    assigning.assign(now(), "k-cleo");
    await settled();
    toasts[0]?.action?.onAction();
    expect(setCommentAssignee).toHaveBeenLastCalledWith("c-1", "k-ana", true);
    await settled();
    expect(now().assignee).toBe("k-ana");
    expect(toasts).toHaveLength(1);
  });

  it("sends nothing and says nothing when it's already assigned to them", () => {
    const { assigning, toasts, setCommentAssignee } = setup();
    assigning.assign({ ...COMMENT, assignee: "k-ana" }, "k-ana");
    assigning.assign(COMMENT, null);
    expect(setCommentAssignee).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it("rolls back a failure with Retry, whose assignment says itself once it's saved", async () => {
    const { assigning, toasts, setCommentAssignee, now } = setup([
      { ok: false, error: SAVE_FAILED },
    ]);
    assigning.assign(COMMENT, "k-ana");
    await settled();
    expect(now()).not.toHaveProperty("assignee");
    expect(toasts[1]).toMatchObject({
      tone: "error",
      message: "Couldn't change the assignee.",
      action: { label: "Retry" },
    });
    toasts[1]?.action?.onAction();
    expect(setCommentAssignee).toHaveBeenCalledTimes(2);
    expect(toasts).toHaveLength(2);
    await settled();
    expect(now().assignee).toBe("k-ana");
    expect(toasts[2]?.message).toBe("Comment T2 assigned to Ana Ruiz");
  });

  it("keeps an Undo a restore when its Retry sends it again", async () => {
    const { assigning, toasts, setCommentAssignee, now } = setup(
      [
        { ok: true, value: undefined },
        { ok: false, error: SAVE_FAILED },
      ],
      { ...COMMENT, assignee: "k-ana" },
    );
    assigning.assign(now(), "k-cleo");
    await settled();
    toasts[0]?.action?.onAction();
    await settled();
    expect(now().assignee).toBe("k-cleo");
    toasts[1]?.action?.onAction();
    expect(setCommentAssignee).toHaveBeenLastCalledWith("c-1", "k-ana", true);
    await settled();
    expect(now().assignee).toBe("k-ana");
  });

  it("says a refusal as the store words it, without Retry", async () => {
    const { assigning, toasts } = setup([{ ok: false, error: NOT_A_MEMBER }]);
    assigning.assign(COMMENT, "k-ana");
    await settled();
    expect(toasts[1]).toEqual({ tone: "error", message: NOT_A_MEMBER });
  });

  it("confirms the dialog's pick once saved, with Undo, and leaves a refusal to the dialog", async () => {
    const { assigning, toasts } = setup([{ ok: false, error: SAVE_FAILED }]);
    expect(await assigning.confirm(COMMENT, "k-ana")).toEqual({ ok: false, error: SAVE_FAILED });
    expect(toasts).toEqual([]);
    expect(await assigning.confirm(COMMENT, "k-ana")).toMatchObject({ ok: true });
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({
      message: "Comment T2 assigned to Ana Ruiz",
      action: { label: "Undo" },
    });
    expect(DIALOG_ERRORS.has(SAVE_FAILED) && DIALOG_ERRORS.has(NOT_A_MEMBER)).toBe(true);
  });
});
