import { describe, expect, it, vi } from "vitest";
import type { Result } from "@/lib/store/store";
import type { Comment } from "@/lib/store/types";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { SAVE_FAILED } from "@/lib/workspace-client/mutations";
import type { ToastInput } from "../ui/ToastProvider";
import { pinMoves } from "./use-pin-move";

const CROP = { blobKey: "crop:c-1", rect: { x: 0, y: 0, width: 800, height: 600 } };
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
  pageId: "page-1",
  crop: CROP,
  mine: true,
};

const settled = () => new Promise((done) => setTimeout(done, 0));

/**
 * The moves over a store holding `comment` that moves it at once and back when the backend
 * answers `results` (one each call, then success), as the workspace's does; the toasts raised.
 */
function setup(results: Result[] = [], comment: Comment = COMMENT) {
  let current = comment;
  const moveComment = vi.fn((_id: string, to: { x: number; y: number }) => {
    const before = current;
    current = { ...current, ...to };
    const result = results.shift() ?? { ok: true, value: undefined };
    if (!result.ok) current = before;
    return Promise.resolve(result);
  });
  const backend = { moveComment } as unknown as ViewerBackend;
  const toasts: ToastInput[] = [];
  const moves = pinMoves({
    backend,
    toast: (toast) => toasts.push(toast),
    numberOf: () => "4",
    commentOf: () => current,
    surfacePinOf: () => ({ x: 80, y: 120 }),
  });
  return { moves, toasts, moveComment, now: () => current };
}

describe("pinMoves (W6, D44)", () => {
  it("says the move at once with Undo, which puts the pin back without a word", async () => {
    const { moves, toasts, moveComment, now } = setup();
    moves.move(COMMENT, { x: 40, y: 50 });
    expect(moveComment).toHaveBeenCalledWith("c-1", { x: 40, y: 50 }, { x: 80, y: 120 });
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ message: "Pin 4 moved", action: { label: "Undo" } });
    await settled();
    toasts[0]?.action?.onAction();
    expect(moveComment).toHaveBeenLastCalledWith("c-1", { x: 10, y: 20 }, { x: 80, y: 120 });
    await settled();
    expect(now()).toMatchObject({ x: 10, y: 20 });
    expect(toasts).toHaveLength(1);
  });

  it("sends where the pin was only while its crop has no marker yet (D43)", () => {
    const marked = { ...COMMENT, crop: { ...CROP, pin: { x: 5, y: 5 } } };
    const { moves, moveComment } = setup([], marked);
    moves.move(marked, { x: 40, y: 50 });
    expect(moveComment).toHaveBeenLastCalledWith("c-1", { x: 40, y: 50 }, undefined);
    const { crop: _crop, ...bare } = COMMENT;
    moves.move(bare, { x: 41, y: 50 });
    expect(moveComment).toHaveBeenLastCalledWith("c-1", { x: 41, y: 50 }, undefined);
  });

  it("sends nothing and says nothing for a drop where the pin already is", () => {
    const { moves, toasts, moveComment } = setup();
    moves.move(COMMENT, { x: 10, y: 20 });
    expect(moveComment).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it("rolls back a failure with Retry, whose move says itself once it's saved", async () => {
    const { moves, toasts, moveComment, now } = setup([{ ok: false, error: SAVE_FAILED }]);
    moves.move(COMMENT, { x: 40, y: 50 });
    await settled();
    expect(now()).toMatchObject({ x: 10, y: 20 });
    expect(toasts[1]).toMatchObject({
      tone: "error",
      message: "Couldn't move the pin.",
      action: { label: "Retry" },
    });
    toasts[1]?.action?.onAction();
    expect(moveComment).toHaveBeenCalledTimes(2);
    expect(toasts).toHaveLength(2);
    await settled();
    expect(now()).toMatchObject({ x: 40, y: 50 });
    expect(toasts[2]?.message).toBe("Pin 4 moved");
  });

  it("says a refusal as the store words it, without Retry", async () => {
    const gone = "This comment is no longer here. It may have been deleted in another tab.";
    const { moves, toasts } = setup([{ ok: false, error: gone }]);
    moves.move(COMMENT, { x: 40, y: 50 });
    await settled();
    expect(toasts[1]).toEqual({ tone: "error", message: gone });
  });
});
