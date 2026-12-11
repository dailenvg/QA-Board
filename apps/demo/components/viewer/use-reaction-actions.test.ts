// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { REACTION_ERROR, REACTION_UNSAID } from "@/lib/reactions/reaction-errors";
import type { Result } from "@/lib/store/store";
import type { ToastInput } from "../ui/ToastProvider";
import type { ReactionActionsValue } from "./reaction-context";
import {
  chipVia,
  dismissRetries,
  newReactionMemory,
  reactionActions,
  useReactionActions,
} from "./use-reaction-actions";

const COMMENT = { kind: "comment", number: "3" } as const;
const TARGET = { commentId: "c-1" };

/** Actions over a backend whose answers the test settles, one per call, in order. */
function setUp() {
  const answers: Array<(result: Result) => void> = [];
  const setReaction = vi.fn(
    () =>
      new Promise<Result>((resolve) => {
        answers.push(resolve);
      }),
  );
  const toasts: ToastInput[] = [];
  const notes: string[] = [];
  const memory = newReactionMemory();
  const actions = reactionActions(
    {
      backend: { setReaction, role: "owner", canReact: true },
      toast: (toast) => toasts.push(toast),
      announce: (note) => notes.push(note),
    },
    memory,
  );
  const answer = async (index: number, result: Result) => {
    answers[index]?.(result);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { setReaction, toasts, notes, actions, answer, memory };
}

const failed = (error: string): Result => ({ ok: false, error });

describe("reaction toggles (U12, U13)", () => {
  it("says a pick in the live region, and a chip toggle not at all", () => {
    const { actions, notes, setReaction } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "pick");
    actions.set(TARGET, "love", false, COMMENT, "chip");
    expect(notes).toEqual(["Love it added to comment 3."]);
    expect(setReaction.mock.calls).toEqual([
      [TARGET, "love", true],
      [TARGET, "love", false],
    ]);
  });

  it("says a chip toggle that takes the chip away (U12), on a comment and on a reply", () => {
    const { actions, notes } = setUp();
    actions.set(TARGET, "love", false, COMMENT, "last-chip");
    actions.set(
      { commentId: "c-1", replyId: "r-1" },
      "dislike",
      false,
      { kind: "reply", author: "Ben" },
      "last-chip",
    );
    expect(notes).toEqual([
      "Love it removed from comment 3.",
      "Dislike removed from the reply by Ben.",
    ]);
  });

  it("calls a chip toggle the last when it takes back yours and no one else's is left", () => {
    expect(chipVia({ mine: true, count: 1 })).toBe("last-chip");
    expect(chipVia({ mine: true, count: 2 })).toBe("chip");
    expect(chipVia({ mine: false, count: 1 })).toBe("chip");
  });

  it("forgets a failure's toast once it's gone or its Retry is used", async () => {
    const { actions, toasts, answer, memory } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.unavailable));
    expect(memory.toasts.size).toBe(1);
    toasts[0]?.onDismiss?.();
    expect(memory.toasts.size).toBe(0);

    actions.set(TARGET, "wow", true, COMMENT, "chip");
    await answer(1, failed(REACTION_ERROR.network(true)));
    expect(memory.toasts.size).toBe(1);
    toasts[1]?.action?.onAction();
    // The Retry's own toggle is in flight, with no toast of its own yet.
    expect(memory.toasts.size).toBe(0);
  });

  it("offers Retry on a network failure, which sends the intended state again, not a flip", async () => {
    const { actions, toasts, setReaction, answer } = setUp();
    actions.set(TARGET, "hmm", false, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.network(false)));
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({
      tone: "error",
      message: "Couldn't remove your reaction.",
      action: { label: "Retry" },
    });
    toasts[0]?.action?.onAction();
    expect(setReaction).toHaveBeenLastCalledWith(TARGET, "hmm", false);
    expect(setReaction).toHaveBeenCalledTimes(2);
  });

  it("toasts any other refusal as unavailable, without Retry", async () => {
    const { actions, toasts, answer } = setUp();
    actions.set(TARGET, "wow", true, COMMENT, "chip");
    await answer(0, failed("That change didn't save. Reload the page and try again."));
    expect(toasts).toEqual([
      expect.objectContaining({ tone: "error", message: REACTION_ERROR.unavailable }),
    ]);
    expect(toasts[0]?.action).toBeUndefined();
  });

  it("sends nothing on a stale Retry, and a newer toggle takes the toast away", async () => {
    const { actions, toasts, setReaction, answer } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.network(true)));
    const toast = toasts[0];
    actions.set(TARGET, "love", true, COMMENT, "chip");
    expect(toast?.signal?.aborted).toBe(true);
    toast?.action?.onAction();
    expect(setReaction).toHaveBeenCalledTimes(2);
  });

  it("stays quiet about a failure a newer toggle of the same reaction overtook", async () => {
    const { actions, toasts, answer } = setUp();
    actions.set(TARGET, "agree", true, COMMENT, "chip");
    actions.set(TARGET, "agree", false, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.network(true)));
    expect(toasts).toEqual([]);
    // A different reaction keeps its own toast.
    actions.set(TARGET, "good", true, COMMENT, "chip");
    await answer(2, failed(REACTION_ERROR.network(true)));
    expect(toasts).toHaveLength(1);
  });
});

describe("a guest's refused toggle (§4.4, U13)", () => {
  it("says it was rate limited (W18), without Retry", async () => {
    const { actions, toasts, answer } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.rateLimited));
    expect(toasts).toEqual([
      expect.objectContaining({
        tone: "error",
        message: "You've reacted a lot in a short time. Try again in a minute.",
      }),
    ]);
    expect(toasts[0]?.action).toBeUndefined();
  });

  it("says nothing when the link asks for its password again (W20)", async () => {
    const { actions, toasts, answer, memory } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    await answer(0, failed(REACTION_UNSAID));
    expect(toasts).toEqual([]);
    expect(memory.toasts.size).toBe(0);
  });

  it.each([
    REACTION_ERROR.closed,
    REACTION_ERROR.paused,
    REACTION_ERROR.signedOff,
    REACTION_ERROR.locked,
    REACTION_ERROR.missing(false),
    REACTION_ERROR.missing(true),
    REACTION_ERROR.full,
  ])("says the link's own refusal as it is, without Retry: %s", async (error) => {
    const { actions, toasts, answer } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    await answer(0, failed(error));
    expect(toasts).toEqual([expect.objectContaining({ tone: "error", message: error })]);
    expect(toasts[0]?.action).toBeUndefined();
  });

  it("sends nothing on a Retry pressed after a newer toggle of the same reaction", async () => {
    const { actions, toasts, setReaction, answer } = setUp();
    actions.set(TARGET, "wow", false, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.network(false)));
    expect(toasts[0]?.action?.label).toBe("Retry");
    actions.set(TARGET, "wow", false, COMMENT, "chip");
    toasts[0]?.action?.onAction();
    expect(setReaction).toHaveBeenCalledTimes(2);
  });
});

describe("once the link closes (U6)", () => {
  it("takes away the toasts that offer Retry, and keeps the closure's own", async () => {
    const { actions, toasts, answer, memory } = setUp();
    actions.set(TARGET, "love", true, COMMENT, "chip");
    actions.set(TARGET, "wow", true, COMMENT, "chip");
    await answer(0, failed(REACTION_ERROR.network(true)));
    await answer(1, failed(REACTION_ERROR.paused));
    dismissRetries(memory);
    expect(toasts.map(({ message, signal }) => [message, signal?.aborted])).toEqual([
      [REACTION_ERROR.network(true), true],
      [REACTION_ERROR.paused, false],
    ]);
    expect(memory.toasts.size).toBe(1);
  });

  it("does so when the backend stops taking reactions", async () => {
    const backend = {
      setReaction: vi.fn(() => Promise.resolve(failed(REACTION_ERROR.network(true)))),
      role: "client" as const,
      canReact: true,
    };
    const toasts: ToastInput[] = [];
    const toast = (input: ToastInput) => toasts.push(input);
    const announce = () => {};
    let value: ReactionActionsValue | undefined;
    function Probe({ canReact }: { canReact: boolean }) {
      value = useReactionActions({ backend: { ...backend, canReact }, toast, announce });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe, { canReact: true })));
    await act(async () => {
      value?.set(TARGET, "love", true, COMMENT, "chip");
      await Promise.resolve();
    });
    expect(toasts[0]?.signal?.aborted).toBe(false);
    act(() => root.render(createElement(Probe, { canReact: false })));
    expect(toasts[0]?.signal?.aborted).toBe(true);
    act(() => root.unmount());
  });
});

describe("useReactionActions", () => {
  it("keeps one value across renders while its backend, toast and announce stay", () => {
    const backend = { setReaction: vi.fn(), role: "owner" as const, canReact: true };
    const toast = () => {};
    const announce = () => {};
    const seen: ReactionActionsValue[] = [];
    function Probe({ tick }: { tick: number }) {
      seen.push(useReactionActions({ backend, toast, announce }));
      return createElement("span", null, tick);
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe, { tick: 1 })));
    act(() => root.render(createElement(Probe, { tick: 2 })));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    act(() => root.unmount());
  });

  it("tells the latest onToggle where a toggle came from, before the store changes, and keeps its value", () => {
    const setReaction = vi.fn(() => new Promise<Result>(() => {}));
    const backend = { setReaction, role: "owner" as const, canReact: true };
    const toast = () => {};
    const announce = () => {};
    const first = vi.fn();
    const callsBefore: number[] = [];
    const second = vi.fn(() => callsBefore.push(setReaction.mock.calls.length));
    const seen: ReactionActionsValue[] = [];
    function Probe({ onToggle }: { onToggle: typeof first }) {
      seen.push(useReactionActions({ backend, toast, announce, onToggle }));
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe, { onToggle: first })));
    act(() => root.render(createElement(Probe, { onToggle: second })));
    expect(seen[1]).toBe(seen[0]);
    seen[1]?.set(TARGET, "hmm", false, COMMENT, "chip");
    seen[1]?.set(TARGET, "hmm", false, COMMENT, "chip", "popover");
    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls).toEqual([
      [TARGET, "hmm", false, "card"],
      [TARGET, "hmm", false, "popover"],
    ]);
    // Each time it ran, the store hadn't heard of that toggle yet.
    expect(callsBefore).toEqual([0, 1]);
    act(() => root.unmount());
  });

  it("offers openNames only when given, calling the latest", () => {
    const backend = { setReaction: vi.fn(), role: "owner" as const, canReact: true };
    const toast = () => {};
    const announce = () => {};
    const opened = vi.fn();
    const seen: ReactionActionsValue[] = [];
    function Probe({ open }: { open: boolean }) {
      seen.push(
        useReactionActions({ backend, toast, announce, openNames: open ? opened : undefined }),
      );
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe, { open: false })));
    expect(seen[0]?.openNames).toBeUndefined();
    act(() => root.render(createElement(Probe, { open: true })));
    seen[1]?.openNames?.("c-1");
    expect(opened).toHaveBeenCalledWith("c-1");
    act(() => root.unmount());
  });

  it("says the last Hmm's removal in the live region from a card and from the popover, alongside the filter's leaveList", () => {
    const setReaction = vi.fn(() => new Promise<Result>(() => {}));
    const backend = { setReaction, role: "owner" as const, canReact: true };
    const events: string[] = [];
    let value: ReactionActionsValue | undefined;
    function Probe() {
      value = useReactionActions({
        backend,
        toast: () => {},
        announce: (note) => events.push(`note: ${note}`),
        onToggle: (_target, _reaction, _on, from) => events.push(`leave from ${from}`),
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    value?.set(TARGET, "hmm", false, COMMENT, "last-chip", "card");
    value?.set(TARGET, "hmm", false, COMMENT, "last-chip", "popover");
    expect(events.filter((event) => event.startsWith("note"))).toEqual([
      "note: Hmm removed from comment 3.",
      "note: Hmm removed from comment 3.",
    ]);
    expect(events.filter((event) => event.startsWith("leave"))).toEqual([
      "leave from card",
      "leave from popover",
    ]);
    act(() => root.unmount());
  });
});
