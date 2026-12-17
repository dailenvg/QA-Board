import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_CAP_MS, SETTLE_QUIET_MS, watchSettle } from "./settle";

const timers = () =>
  ({
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  }) as unknown as Window;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("watchSettle", () => {
  it(`settles once the layout holds still for ${SETTLE_QUIET_MS} ms`, () => {
    let layout = 0;
    const settled = vi.fn();
    const settle = watchSettle(timers(), () => String(layout), settled);
    settle.restart();
    vi.advanceTimersByTime(300);
    layout = 1;
    vi.advanceTimersByTime(SETTLE_QUIET_MS - 100);
    expect(settle.isSettled()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(settle.isSettled()).toBe(true);
    expect(settled).toHaveBeenCalledOnce();
  });

  it(`settles after ${SETTLE_CAP_MS} ms however much the page moves`, () => {
    let layout = 0;
    const settled = vi.fn();
    const settle = watchSettle(timers(), () => String((layout += 1)), settled);
    settle.restart();
    vi.advanceTimersByTime(SETTLE_CAP_MS - 100);
    expect(settled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(settled).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(SETTLE_CAP_MS);
    expect(settled).toHaveBeenCalledOnce();
  });

  it("starts over on a new route", () => {
    const settled = vi.fn();
    const settle = watchSettle(timers(), () => "same", settled);
    settle.restart();
    vi.advanceTimersByTime(SETTLE_QUIET_MS);
    settle.restart();
    expect(settle.isSettled()).toBe(false);
    vi.advanceTimersByTime(SETTLE_QUIET_MS);
    expect(settled).toHaveBeenCalledTimes(2);
  });
});
