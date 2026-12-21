import { describe, expect, it } from "vitest";
import { FOCUS_GUARD_MS, returnsFocus, undoesReturn } from "./use-live-focus";

const LONG_AGO = FOCUS_GUARD_MS + 1;

describe("the live frame's focus guard", () => {
  it("gives a text field its focus back when the page took it unasked", () => {
    expect(returnsFocus({ fromField: true, sincePointer: LONG_AGO, sinceTab: LONG_AGO })).toBe(
      true,
    );
  });

  it("lets the frame keep focus after a click in it, even one relayed after the blur", () => {
    expect(returnsFocus({ fromField: true, sincePointer: 20, sinceTab: LONG_AGO })).toBe(false);
    expect(returnsFocus({ fromField: true, sincePointer: -40, sinceTab: LONG_AGO })).toBe(false);
  });

  it("lets Tab move focus into the frame", () => {
    expect(returnsFocus({ fromField: true, sincePointer: LONG_AGO, sinceTab: 30 })).toBe(false);
  });

  it("leaves focus alone when no text field had it", () => {
    expect(returnsFocus({ fromField: false, sincePointer: LONG_AGO, sinceTab: LONG_AGO })).toBe(
      false,
    );
  });
});

describe("undoing the focus guard", () => {
  it("gives the frame its focus back when the click's relay lands just after the guard acted", () => {
    expect(undoesReturn(0)).toBe(true);
    expect(undoesReturn(120)).toBe(true);
    expect(undoesReturn(FOCUS_GUARD_MS)).toBe(true);
  });

  it("leaves the field focused for a later click, or with no guard action to undo", () => {
    expect(undoesReturn(FOCUS_GUARD_MS + 1)).toBe(false);
    expect(undoesReturn(Infinity)).toBe(false);
    expect(undoesReturn(-5)).toBe(false);
  });
});
