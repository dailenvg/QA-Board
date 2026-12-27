import { describe, expect, it } from "vitest";
import {
  anchorCorrection,
  anchorOn,
  clampZoom,
  effectiveZoom,
  fitLevelIn,
  gripPinch,
  MAX_ZOOM,
  MIN_ZOOM,
  pinchPoint,
  pinchSpan,
  pinchStart,
  pinchZoom,
  visibleCentre,
  wheelZoom,
  zoomLabel,
  zoomStepDown,
  zoomStepUp,
} from "./stage-zoom";

describe("zoom steps", () => {
  it("moves to the next step either way", () => {
    expect(zoomStepUp(1)).toBe(1.25);
    expect(zoomStepDown(1)).toBe(0.75);
    expect(zoomStepUp(0.25)).toBe(0.33);
    expect(zoomStepDown(0.33)).toBe(0.25);
    expect(zoomStepUp(3)).toBe(4);
  });

  it("steps from a level between steps, as Fit or the wheel leave it", () => {
    expect(zoomStepUp(0.42)).toBe(0.5);
    expect(zoomStepDown(0.42)).toBe(0.33);
    expect(zoomStepUp(1.8)).toBe(2);
    expect(zoomStepDown(1.8)).toBe(1.5);
  });

  it("skips a step too close to the level to show a change", () => {
    expect(zoomStepUp(0.497)).toBe(0.67);
    expect(zoomStepDown(1.004)).toBe(0.75);
  });

  it("stops at the limits", () => {
    expect(zoomStepUp(MAX_ZOOM)).toBeNull();
    expect(zoomStepDown(MIN_ZOOM)).toBeNull();
  });

  it("only zooms in from a Fit below the smallest step (a very wide image)", () => {
    expect(zoomStepDown(0.0625)).toBeNull();
    expect(zoomStepUp(0.0625)).toBe(0.25);
  });
});

describe("clampZoom and effectiveZoom", () => {
  it("keeps levels from 25% to 400%", () => {
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(1.3)).toBe(1.3);
  });

  it("reads Fit as the fit's own level, once it's measured", () => {
    expect(effectiveZoom("fit", 0.6)).toBe(0.6);
    expect(effectiveZoom("fit", null)).toBeNull();
    expect(effectiveZoom(2, 0.6)).toBe(2);
  });

  it("labels Fit and percentages", () => {
    expect(zoomLabel("fit")).toBe("Fit");
    expect(zoomLabel(1)).toBe("100%");
    expect(zoomLabel(0.333)).toBe("33%");
  });
});

describe("wheelZoom", () => {
  it("zooms in on a wheel up (or a pinch out) and out on a wheel down", () => {
    expect(wheelZoom(1, -100)).toBeCloseTo(Math.exp(0.2));
    expect(wheelZoom(1, 100)).toBeCloseTo(Math.exp(-0.2));
  });

  it("moves a pinch's small deltas by a little", () => {
    const next = wheelZoom(1, -4) ?? 0;
    expect(next).toBeGreaterThan(1);
    expect(next).toBeLessThan(1.01);
  });

  it("caps one event's move, in px, line or page mode", () => {
    const notch = wheelZoom(1, -100);
    expect(wheelZoom(1, -1000)).toBe(notch);
    expect(wheelZoom(1, -3, 1)).toBeCloseTo(Math.exp(48 * 0.002));
    expect(wheelZoom(1, -1, 2)).toBe(notch);
  });

  it("clamps to the limits, and does nothing at them", () => {
    expect(wheelZoom(3.9, -100)).toBe(MAX_ZOOM);
    expect(wheelZoom(MAX_ZOOM, -100)).toBeNull();
    expect(wheelZoom(MIN_ZOOM, 100)).toBeNull();
    expect(wheelZoom(1, 0)).toBeNull();
  });

  it("never zooms in when asked to zoom out from a Fit below the smallest level", () => {
    expect(wheelZoom(0.1, 100)).toBeNull();
    expect(wheelZoom(0.1, -100)).toBe(MIN_ZOOM);
  });
});

describe("the anchor", () => {
  const before = { left: 100, top: -200, width: 1000, height: 3000 };

  it("finds the spot under the point as fractions of the surface", () => {
    expect(anchorOn({ x: 600, y: 400 }, before)).toEqual({ x: 0.5, y: 0.2 });
  });

  it("keeps a point in the stage's margin on the surface's nearest edge", () => {
    expect(anchorOn({ x: 20, y: 3000 }, before)).toEqual({ x: 0, y: 1 });
  });

  it("scrolls by however far the spot moved from the point", () => {
    const point = { x: 600, y: 400 };
    const anchor = anchorOn(point, before);
    // Twice the size, from the same top left: the spot moved 500 px right and 600 px down.
    const after = { left: 100, top: -200, width: 2000, height: 6000 };
    expect(anchorCorrection(anchor, after, point)).toEqual({ x: 500, y: 600 });
    // Once scrolled by that much, the spot is under the point again.
    const scrolled = { ...after, left: after.left - 500, top: after.top - 600 };
    expect(anchorCorrection(anchor, scrolled, point)).toEqual({ x: 0, y: 0 });
  });

  it("zooms around the centre of the stage's visible part", () => {
    const viewport = { width: 1280, height: 800 };
    expect(visibleCentre({ left: 40, top: 80, width: 900, height: 700 }, viewport)).toEqual({
      x: 490,
      y: 430,
    });
    // A stage running past the bottom of the window: its centre on screen.
    expect(visibleCentre({ left: 0, top: 100, width: 1280, height: 1500 }, viewport)).toEqual({
      x: 640,
      y: 450,
    });
  });
});

describe("a pinch", () => {
  /** A 1440 px snapshot on a phone fits at 24%: below the smallest step. */
  const phone = { left: 12, top: 100, width: 345.6, height: 2400 };
  const span = (distance: number, middle = { x: 180, y: 400 }) => ({ middle, distance });
  const drawnAt = (level: number, fit: number) =>
    gripPinch({ left: 0, top: 0, width: 1000 * level, height: 900 }, 1000, fit, span(100));

  it("is the point between two fingers and how far apart they are", () => {
    expect(pinchSpan({ x: 100, y: 200 }, { x: 160, y: 280 })).toEqual({
      middle: { x: 130, y: 240 },
      distance: 100,
    });
    expect(pinchSpan({ x: 5, y: 5 }, { x: 5, y: 5 }).distance).toBe(1);
  });

  it("knows the level Fit would draw at while zoomed, never above 100%", () => {
    expect(fitLevelIn(345.6, 1440)).toBeCloseTo(0.24);
    expect(fitLevelIn(800, 600)).toBe(1);
  });

  it("zooms by as much as the fingers move apart, from the level drawn", () => {
    expect(pinchZoom(drawnAt(0.5, 0.3), 200)).toBe(1);
    expect(pinchZoom(drawnAt(1, 0.3), 50)).toBe(0.5);
  });

  it("waits for the fingers to move 16 px apart or together, then zooms from there", () => {
    expect(pinchStart(100, 100)).toBeNull();
    expect(pinchStart(100, 116)).toBeNull();
    expect(pinchStart(100, 84)).toBeNull();
    expect(pinchStart(100, 117)).toBe(116);
    expect(pinchStart(100, 83)).toBe(84);
    // However far the first move past it goes.
    expect(pinchStart(100, 300)).toBe(116);
  });

  it("doesn't jump as it leaves a Fit below 25%", () => {
    const grip = gripPinch(phone, 1440, 0.24, span(100));
    expect(pinchZoom(grip, 100)).toBe("fit");
    expect(pinchZoom(grip, 102)).toBeCloseTo(0.2448);
    expect(pinchZoom(grip, 200)).toBeCloseTo(0.48);
  });

  it("stops at Fit, as Fit itself, however low it is", () => {
    expect(pinchZoom(drawnAt(0.5, 0.24), 10)).toBe("fit");
    expect(pinchZoom(drawnAt(0.5, 0.24), 49)).toBeCloseTo(0.245);
    // Within 1% is Fit: the level would read the same.
    expect(pinchZoom(drawnAt(1, 0.5), 50.4)).toBe("fit");
    expect(pinchZoom(drawnAt(2, 1), 1)).toBe("fit");
  });

  it("stops at 400%", () => {
    expect(pinchZoom(drawnAt(1, 0.3), 1000)).toBe(MAX_ZOOM);
    expect(pinchZoom(drawnAt(MAX_ZOOM, 0.3), 101)).toBe(MAX_ZOOM);
  });

  it("from under Fit, stays there going out and passes Fit going in", () => {
    const under = drawnAt(0.5, 1);
    expect(pinchZoom(under, 100)).toBe(0.5);
    expect(pinchZoom(under, 20)).toBe(0.5);
    expect(pinchZoom(under, 150)).toBe(0.75);
    expect(pinchZoom(under, 200)).toBe("fit");
    expect(pinchZoom(under, 300)).toBe(1.5);
  });

  it("keeps the spot it started on under the fingers as they move", () => {
    const grip = gripPinch(phone, 1440, 0.24, span(100));
    expect(pinchPoint(grip, { x: 180, y: 400 })).toEqual({ x: 180, y: 400 });
    const point = pinchPoint(grip, { x: 220, y: 330 });
    const doubled = { ...phone, width: phone.width * 2, height: phone.height * 2 };
    const by = anchorCorrection(grip.on, doubled, point);
    // The spot was 168 px into the surface and 300 px down it: twice that now, 40 px to the
    // right of and 70 px above where it was.
    expect(by.x).toBeCloseTo(168 - 40);
    expect(by.y).toBeCloseTo(300 + 70);
  });

  it("moves nothing as it starts in the stage's margin", () => {
    const middle = { x: 4, y: 2530 };
    const grip = gripPinch(phone, 1440, 0.24, span(100, middle));
    expect(grip.on).toEqual({ x: 0, y: 1 });
    const by = anchorCorrection(grip.on, phone, pinchPoint(grip, middle));
    expect(by).toEqual({ x: 0, y: 0 });
  });
});
