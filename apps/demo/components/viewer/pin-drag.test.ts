import { describe, expect, it } from "vitest";
import { dragPlace, glideFrom, pastThreshold } from "./pin-drag";

const BOX = { width: 800, height: 400 };

describe("pastThreshold (D46)", () => {
  it("lifts a pin only once the pointer has gone 4px", () => {
    expect(pastThreshold({ x: 3, y: 0 })).toBe(false);
    expect(pastThreshold({ x: 2, y: 2 })).toBe(false);
    expect(pastThreshold({ x: 0, y: -4 })).toBe(true);
    expect(pastThreshold({ x: 3, y: 3 })).toBe(true);
  });
});

describe("dragPlace", () => {
  it("adds the pointer's travel to the pin's place, as percentages of the surface", () => {
    expect(dragPlace({ x: 10, y: 20 }, { x: 80, y: -40 }, BOX)).toEqual({
      point: { x: 20, y: 10 },
      offset: { x: 80, y: -40 },
    });
  });

  it("keeps the pin on the surface, and shifts it only as far as it can go", () => {
    expect(dragPlace({ x: 95, y: 5 }, { x: 400, y: -400 }, BOX)).toEqual({
      point: { x: 100, y: 0 },
      offset: { x: 40, y: -20 },
    });
  });

  it("rounds the landing place as a placed pin is, and shows the pin exactly there", () => {
    const { point, offset } = dragPlace({ x: 10, y: 10 }, { x: 1, y: 1 }, { width: 3, height: 7 });
    expect(point).toEqual({ x: 43.33, y: 24.29 });
    expect(offset.x).toBeCloseTo(((43.33 - 10) / 100) * 3, 10);
    expect(offset.y).toBeCloseTo(((24.29 - 10) / 100) * 7, 10);
  });
});

describe("glideFrom (U14)", () => {
  it("is how far back, in px, a moved pin starts its glide", () => {
    expect(glideFrom({ x: 10, y: 20 }, { x: 30, y: 10 }, BOX)).toEqual({ x: -160, y: 40 });
    expect(glideFrom({ x: 30, y: 10 }, { x: 30, y: 10 }, BOX)).toEqual({ x: 0, y: 0 });
  });
});
