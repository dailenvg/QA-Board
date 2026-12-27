// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { safeInsets } from "./safe-area";

const root = document.documentElement;

afterEach(() => root.removeAttribute("style"));

describe("safeInsets", () => {
  it("reads the edges' tokens in px", () => {
    root.style.setProperty("--safe-top", "59px");
    root.style.setProperty("--safe-bottom", "34px");
    expect(safeInsets()).toEqual({ top: 59, right: 0, bottom: 34, left: 0 });
  });

  it("is 0 on every side where nothing sets them", () => {
    expect(safeInsets()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
