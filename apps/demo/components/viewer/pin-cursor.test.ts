import { describe, expect, it } from "vitest";
import { pointAt, steppedPoint } from "./pin-cursor";

describe("pointAt", () => {
  const box = { left: 100, top: 50, width: 400, height: 200 };

  it("turns a click into percentages of the surface, rounded to two places", () => {
    expect(pointAt(box, 200, 150)).toEqual({ x: 25, y: 50 });
    expect(pointAt(box, 101, 51)).toEqual({ x: 0.25, y: 0.5 });
    expect(pointAt({ ...box, width: 3 }, 102, 50)).toEqual({ x: 66.67, y: 0 });
  });

  it("keeps a point off the surface on its edge, and gives none for an empty surface", () => {
    expect(pointAt(box, 0, 1000)).toEqual({ x: 0, y: 100 });
    expect(pointAt({ ...box, height: 0 }, 200, 150)).toBeNull();
  });
});

describe("steppedPoint", () => {
  it("moves 2% per arrow key and 10% with Shift, kept on the surface", () => {
    const at = { x: 50, y: 5 };
    expect(steppedPoint(at, "ArrowRight", false)).toEqual({ x: 52, y: 5 });
    expect(steppedPoint(at, "ArrowLeft", true)).toEqual({ x: 40, y: 5 });
    expect(steppedPoint(at, "ArrowDown", false)).toEqual({ x: 50, y: 7 });
    expect(steppedPoint(at, "ArrowUp", true)).toEqual({ x: 50, y: 0 });
  });

  it("ignores any other key", () => {
    expect(steppedPoint({ x: 50, y: 50 }, "Enter", false)).toBeNull();
    expect(steppedPoint({ x: 50, y: 50 }, "a", true)).toBeNull();
  });
});
