import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PULL_WAIT_MS, waitForPull, type PullSource } from "./comment-link-wait";

type Status = ReturnType<PullSource["status"]> & { checkedAt?: number | null };

/** A sync source the test moves by hand. */
function fakeSource(start: Partial<Status> = {}) {
  let status: Status = { phase: "idle", pullHeld: false, pulledAt: null, ...start };
  const listeners = new Set<() => void>();
  const source: PullSource = {
    status: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const set = (change: Partial<Status>) => {
    status = { ...status, ...change };
    for (const listener of [...listeners]) listener();
  };
  return { source, set, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("waitForPull", () => {
  it("settles when a pull completes", () => {
    const { source, set } = fakeSource();
    const settled = vi.fn();
    waitForPull(source, settled);
    set({ phase: "syncing" });
    expect(settled).not.toHaveBeenCalled();
    set({ phase: "idle", pulledAt: 100 });
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("waits for a pull later than the one already done when it began", () => {
    const { source, set } = fakeSource({ pulledAt: 100 });
    const settled = vi.fn();
    waitForPull(source, settled);
    set({ phase: "syncing" });
    set({ pulledAt: 100 });
    expect(settled).not.toHaveBeenCalled();
    set({ pulledAt: 200 });
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("stays open through a push, which moves checkedAt but not pulledAt", () => {
    const { source, set } = fakeSource();
    const settled = vi.fn();
    waitForPull(source, settled);
    set({ phase: "syncing" });
    set({ phase: "idle", checkedAt: 100 });
    expect(settled).not.toHaveBeenCalled();
    set({ phase: "idle", checkedAt: 200, pulledAt: 200 });
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["held", { pullHeld: true }],
    ["an error", { phase: "error" }],
    ["a gone link", { phase: "gone" }],
  ] as const)("settles on %s", (_name, change) => {
    const { source, set } = fakeSource();
    const settled = vi.fn();
    waitForPull(source, settled);
    set(change);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("settles at once when the sync is already held, in error or gone", () => {
    const settled = vi.fn();
    waitForPull(fakeSource({ pullHeld: true }).source, settled);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("settles once the cap passes, and only then", () => {
    const { source, listeners } = fakeSource();
    const settled = vi.fn();
    waitForPull(source, settled);
    vi.advanceTimersByTime(PULL_WAIT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it("settles only once, however much follows", () => {
    const { source, set } = fakeSource();
    const settled = vi.fn();
    waitForPull(source, settled);
    set({ pulledAt: 1 });
    set({ pulledAt: 2 });
    vi.advanceTimersByTime(PULL_WAIT_MS);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("cancels without settling, and drops its timer and subscription", () => {
    const { source, set, listeners } = fakeSource();
    const settled = vi.fn();
    const cancel = waitForPull(source, settled);
    cancel();
    expect(listeners.size).toBe(0);
    set({ pulledAt: 1 });
    vi.advanceTimersByTime(PULL_WAIT_MS * 2);
    expect(settled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
