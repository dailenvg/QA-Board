import { describe, expect, it } from "vitest";
import { pickerKey } from "./picker-keys";

describe("the reaction picker's keys (U9)", () => {
  it("moves along the row, wrapping, with Up and Down as aliases", () => {
    expect(pickerKey("ArrowRight", 0, 6)).toEqual({ kind: "move", index: 1 });
    expect(pickerKey("ArrowRight", 5, 6)).toEqual({ kind: "move", index: 0 });
    expect(pickerKey("ArrowLeft", 0, 6)).toEqual({ kind: "move", index: 5 });
    expect(pickerKey("ArrowDown", 2, 6)).toEqual({ kind: "move", index: 3 });
    expect(pickerKey("ArrowUp", 2, 6)).toEqual({ kind: "move", index: 1 });
  });

  it("goes to either end with Home and End", () => {
    expect(pickerKey("Home", 4, 6)).toEqual({ kind: "move", index: 0 });
    expect(pickerKey("End", 1, 6)).toEqual({ kind: "move", index: 5 });
  });

  it("picks with Enter or Space, and closes with Escape (focus back) or Tab (focus moves on)", () => {
    expect(pickerKey("Enter", 2, 6)).toEqual({ kind: "pick" });
    expect(pickerKey(" ", 2, 6)).toEqual({ kind: "pick" });
    expect(pickerKey("Escape", 2, 6)).toEqual({ kind: "close", returnFocus: true });
    expect(pickerKey("Tab", 2, 6)).toEqual({ kind: "close", returnFocus: false });
    expect(pickerKey("a", 2, 6)).toBeNull();
  });
});
