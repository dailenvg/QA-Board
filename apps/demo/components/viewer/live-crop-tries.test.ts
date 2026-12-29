import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareCrop } from "@/lib/crop/prepare-crop";
import { liveCropTries } from "./live-crop-tries";
import { CAPTURE_WAIT_MS, type CaptureAnswer } from "./use-live-comment";

const read = () => ({ viewport: { width: 1440, height: 900 }, pin: { x: 50, y: 50 } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A whole send's tries, as `sendDraft` runs them, then its line in the console. */
async function fail(capture: () => Promise<CaptureAnswer>, locate: typeof read | (() => null)) {
  const tries = liveCropTries({ capture, read: locate });
  const ready = prepareCrop(tries.take, { limits: tries.limits });
  await vi.runAllTimersAsync();
  expect(await ready).toBeNull();
  tries.logFailure();
  expect(console.warn).toHaveBeenCalledTimes(1);
  return vi.mocked(console.warn).mock.lastCall?.[0] as string;
}

describe("liveCropTries", () => {
  it("doesn't try again after the overlay ran out of time, and says so", async () => {
    const capture = vi.fn(() => Promise.resolve<CaptureAnswer>({ failed: "timeout" }));
    expect(await fail(capture, read)).toBe("squint live: no screenshot (timeout) after 0 ms");
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("gives an overlay that never answers one try, for the whole limit", async () => {
    const capture = vi.fn(() => new Promise<CaptureAnswer>(() => {}));
    expect(await fail(capture, read)).toBe(
      `squint live: no screenshot (timeout) after ${CAPTURE_WAIT_MS} ms`,
    );
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("tries again after any other failure, and says the last one's reason", async () => {
    const capture = vi.fn(() => Promise.resolve<CaptureAnswer>({ failed: "blocked" }));
    expect(await fail(capture, read)).toMatch(/\(blocked\) after \d+ ms$/);
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it("calls bytes that aren't a picture, or no frame at all, other", async () => {
    const junk = () => Promise.resolve<CaptureAnswer>({ bytes: new Uint8Array([1, 2, 3]) });
    expect(await fail(junk, read)).toContain("(other)");
    vi.mocked(console.warn).mockClear();
    expect(await fail(junk, () => null)).toContain("(other)");
  });
});
