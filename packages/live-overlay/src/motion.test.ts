import { describe, expect, it } from "vitest";
import { microTransition, scrollBehavior } from "./motion";

function windowPreferring(reduce: boolean): Window {
  return { matchMedia: () => ({ matches: reduce }) } as unknown as Window;
}

describe("overlay motion (D42, S14)", () => {
  it("uses lib/motion's micro duration and easing", () => {
    expect(microTransition(windowPreferring(false), ["opacity", "transform"])).toBe(
      "opacity 180ms cubic-bezier(0.22,1,0.36,1),transform 180ms cubic-bezier(0.22,1,0.36,1)",
    );
    expect(scrollBehavior(windowPreferring(false))).toBe("smooth");
  });

  it("turns motion off for reduced motion", () => {
    expect(microTransition(windowPreferring(true), ["opacity"])).toBe("none");
    expect(scrollBehavior(windowPreferring(true))).toBe("auto");
  });
});
