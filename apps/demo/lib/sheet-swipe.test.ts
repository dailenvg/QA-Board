import { describe, expect, it } from "vitest";
import { sheetSwipe } from "./motion";
import { closesOnRelease } from "./sheet-swipe";

const { distance, share, flick, flickFrom } = sheetSwipe;
const TALL = 700;
const SHORT = 200;

describe("closesOnRelease", () => {
  it("closes once dragged far enough, and not before", () => {
    expect(closesOnRelease({ offset: distance, velocity: 0, height: TALL })).toBe(true);
    expect(closesOnRelease({ offset: distance - 1, velocity: 0, height: TALL })).toBe(false);
  });

  it("asks less of a short sheet", () => {
    expect(closesOnRelease({ offset: SHORT * share, velocity: 0, height: SHORT })).toBe(true);
    expect(closesOnRelease({ offset: SHORT * share - 1, velocity: 0, height: SHORT })).toBe(false);
  });

  it("closes on a flick down, but not on a tap that slid", () => {
    expect(closesOnRelease({ offset: flickFrom, velocity: flick, height: TALL })).toBe(true);
    expect(closesOnRelease({ offset: flickFrom - 1, velocity: flick, height: TALL })).toBe(false);
    expect(closesOnRelease({ offset: flickFrom, velocity: flick - 1, height: TALL })).toBe(false);
  });

  it("stays when flicked back up, however far down it was", () => {
    expect(closesOnRelease({ offset: distance * 2, velocity: -flick, height: TALL })).toBe(false);
  });

  it("stays when it never moved", () => {
    expect(closesOnRelease({ offset: 0, velocity: 0, height: TALL })).toBe(false);
  });
});
