// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { lockScroll } from "./use-scroll-lock";

const { style } = document.body;

afterEach(() => {
  style.overflow = "";
});

describe("lockScroll", () => {
  it("holds the page, then gives back the overflow it had", () => {
    style.overflow = "clip";
    const release = lockScroll();
    expect(style.overflow).toBe("hidden");
    release();
    expect(style.overflow).toBe("clip");
  });

  it("holds it until the last layer goes, whichever closes first", () => {
    const menu = lockScroll();
    const dialog = lockScroll();
    menu();
    menu();
    expect(style.overflow).toBe("hidden");
    dialog();
    expect(style.overflow).toBe("");
  });
});
