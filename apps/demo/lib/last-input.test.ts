// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { lastInputWasKeyboard } from "./last-input";

describe("lastInputWasKeyboard", () => {
  it("ignores a script's pointerdown, as motion sends for Enter on a button", () => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(lastInputWasKeyboard()).toBe(true);
  });
});
