import { afterEach, describe, expect, it, vi } from "vitest";
import { revealAnchor } from "./reveal";

const ANCHOR = { selector: "#cta", xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 20 };

afterEach(() => {
  document.body.innerHTML = "";
});

describe("revealAnchor (U7)", () => {
  it("scrolls the pin's element to the middle of the view", () => {
    document.body.innerHTML = '<button id="cta">Go</button>';
    const cta = document.getElementById("cta") as HTMLElement;
    const scroll = vi.spyOn(cta, "scrollIntoView").mockImplementation(() => undefined);
    expect(revealAnchor(window, ANCHOR)).toBe(true);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
  });

  it("centres it above a covered bottom (a phone's docked composer)", () => {
    document.body.innerHTML = '<button id="cta">Go</button>';
    const cta = document.getElementById("cta") as HTMLElement;
    vi.spyOn(cta, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 500, width: 100, height: 40 }),
    );
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    expect(revealAnchor(window, ANCHOR, 400)).toBe(true);
    // Its middle (520) to the middle of the 400 px left above the inset (200).
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: 320 }));
  });

  it("does nothing when the element is gone", () => {
    expect(revealAnchor(window, ANCHOR)).toBe(false);
  });
});
