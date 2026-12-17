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

  it("does nothing when the element is gone", () => {
    expect(revealAnchor(window, ANCHOR)).toBe(false);
  });
});
