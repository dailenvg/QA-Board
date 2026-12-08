import { describe, expect, it } from "vitest";
import { cappedHeight, chooseSide, MIN_CAPPED_HEIGHT, scrollToShow, slideInto } from "./menu-side";

describe("chooseSide", () => {
  it("keeps the preferred side when the menu fits there", () => {
    expect(chooseSide("below", { above: 500, below: 200 }, 150)).toBe("below");
    expect(chooseSide("above", { above: 200, below: 500 }, 150)).toBe("above");
  });

  it("flips when only the other side has room", () => {
    expect(chooseSide("below", { above: 300, below: 40 }, 150)).toBe("above");
    expect(chooseSide("above", { above: 40, below: 300 }, 150)).toBe("below");
  });

  it("takes the side with more room when it fits neither, and the preferred on a tie", () => {
    expect(chooseSide("below", { above: 120, below: 30 }, 170)).toBe("above");
    expect(chooseSide("below", { above: 30, below: 120 }, 170)).toBe("below");
    expect(chooseSide("above", { above: 20, below: 90 }, 170)).toBe("below");
    expect(chooseSide("below", { above: 60, below: 60 }, 170)).toBe("below");
  });
});

describe("cappedHeight", () => {
  it("leaves a menu that fits on its side uncapped", () => {
    expect(cappedHeight("below", { above: 50, below: 400 }, 300, 12)).toBeNull();
    expect(cappedHeight("above", { above: 300, below: 0 }, 300, 12)).toBeNull();
  });

  it("caps one that doesn't to the room on its side, less the margin", () => {
    expect(cappedHeight("above", { above: 250.6, below: 120 }, 400, 12)).toBe(238);
    expect(cappedHeight("below", { above: 100, below: 300 }, 400, 12)).toBe(288);
  });

  it("never caps below about three items, so it still reads as a menu", () => {
    expect(cappedHeight("below", { above: 40, below: 90 }, 400, 12)).toBe(MIN_CAPPED_HEIGHT);
    expect(cappedHeight("below", { above: 0, below: 0 }, 400, 12)).toBe(MIN_CAPPED_HEIGHT);
  });
});

describe("slideInto", () => {
  const bounds = { left: 12, right: 400 };

  it("leaves a menu inside its bounds where it is", () => {
    expect(slideInto(50, 300, bounds, 8)).toBe(0);
  });

  it("slides one past either edge back inside, keeping the edge room", () => {
    expect(slideInto(-61, 300, bounds, 8)).toBe(81);
    expect(slideInto(150, 300, bounds, 8)).toBe(-58);
  });

  it("centres one wider than the room", () => {
    expect(slideInto(10, 300, { left: 330, right: 634 }, 8)).toBe(322);
  });
});

describe("scrollToShow", () => {
  const bounds = { top: 382, bottom: 463 };

  it("doesn't scroll for a menu already in view", () => {
    expect(scrollToShow(400, 440, bounds, 4)).toBe(0);
  });

  it("scrolls down just enough for one below, up for one above", () => {
    expect(scrollToShow(430, 470, bounds, 4)).toBe(11);
    expect(scrollToShow(350, 420, bounds, 4)).toBe(-36);
  });

  it("gives up edge room to show one barely shorter than the scroller whole", () => {
    expect(scrollToShow(420, 500, bounds, 4)).toBe(38);
  });

  it("keeps the top in view for one taller than the scroller", () => {
    expect(scrollToShow(420, 600, bounds, 4)).toBe(38);
  });
});
