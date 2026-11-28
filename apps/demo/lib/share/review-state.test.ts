import { describe, expect, it } from "vitest";
import { closure, CLOSURE_ERRORS } from "./review-state";
import { effectiveDeadline, extendedDeadline } from "./review-window";

const HOUR = 60 * 60 * 1000;

describe("effective deadline", () => {
  it("counts the window from the link's creation until an Extend sets its own end", () => {
    expect(effectiveDeadline(1_000, 72, null)).toBe(1_000 + 72 * HOUR);
    expect(effectiveDeadline(1_000, 72, 999 * HOUR)).toBe(999 * HOUR);
  });

  it("has no end without a limit", () => {
    expect(effectiveDeadline(1_000, null, null)).toBeNull();
  });

  it("extends an open review from its end, and a closed one from now", () => {
    const end = 100 * HOUR;
    expect(extendedDeadline(end, 90 * HOUR, "24h")).toBe(end + 24 * HOUR);
    expect(extendedDeadline(end, 120 * HOUR, "72h")).toBe(120 * HOUR + 72 * HOUR);
    expect(extendedDeadline(end, end, "7d")).toBe(end + 168 * HOUR);
  });
});

describe("closure", () => {
  const open = { reviewEndsAt: 10_000, commentsPaused: false };

  it.each([
    ["open", open, 9_999],
    ["closed", open, 10_000],
    ["open", { reviewEndsAt: null, commentsPaused: false }, Number.MAX_SAFE_INTEGER],
    ["comments-paused", { ...open, commentsPaused: true }, 0],
    ["comments-paused", { ...open, commentsPaused: true }, 20_000],
    ["signed-off", { ...open, commentsPaused: true, signedOff: true }, 20_000],
    ["signed-off", { ...open, signedOff: true }, 0],
  ] as const)("is %s for %o at %i", (expected, state, now) => {
    expect(closure(state, now)).toBe(expected);
  });

  it("names each refusal as the guest routes answer it", () => {
    expect(CLOSURE_ERRORS).toEqual({
      closed: "review-closed",
      "comments-paused": "comments-paused",
      "signed-off": "signed-off",
    });
  });
});
