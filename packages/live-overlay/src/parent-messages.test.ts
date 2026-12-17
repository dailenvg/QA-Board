import { describe, expect, it } from "vitest";
import { acceptsFrom, parseParentMessage } from "./parent-messages";
import { LIMITS } from "./protocol";

const APP = "https://squintreview.app";
const parent = {} as Window;
const ANCHOR = { selector: "#cta", xPct: 10, yPct: 20, viewportXPct: 30, viewportYPct: 40 };

function event(origin: string, source: unknown, isTrusted = true): MessageEvent {
  return { origin, source, isTrusted } as MessageEvent;
}

describe("acceptsFrom", () => {
  it("takes the frame's own parent on the app's origin", () => {
    expect(acceptsFrom(event(APP, parent), parent, APP)).toBe(true);
  });

  it("refuses the wrong origin", () => {
    expect(acceptsFrom(event("https://evil.example", parent), parent, APP)).toBe(false);
    expect(acceptsFrom(event("https://tabc.live.squintreview.app", parent), parent, APP)).toBe(
      false,
    );
  });

  it("refuses a message the page made itself, with the right source and origin", () => {
    expect(acceptsFrom(event(APP, parent, false), parent, APP)).toBe(false);
  });

  it("refuses the wrong source, the app's origin notwithstanding", () => {
    expect(acceptsFrom(event(APP, {}), parent, APP)).toBe(false);
    expect(acceptsFrom(event(APP, null), parent, APP)).toBe(false);
  });
});

describe("parseParentMessage", () => {
  it.each([
    { type: "mode", mode: "comment" },
    { type: "scale", scale: 0.5 },
    { type: "pins", pins: [{ id: "c1", anchor: ANCHOR }] },
    { type: "pins", pins: [{ id: "c1", anchor: { ...ANCHOR, label: 'button "Go"' } }] },
    { type: "probe-at", x: 10, y: 20 },
    { type: "place-at", x: 10, y: 20 },
    { type: "scroll", unit: "page", direction: -1 },
    { type: "reveal", id: "c1" },
    { type: "navigate", route: "/pricing" },
    { type: "navigate", step: "back" },
    { type: "capture" },
  ])("takes $type", (message) => {
    expect(parseParentMessage(message)).toEqual(message);
  });

  it("keeps only the fields it knows", () => {
    expect(parseParentMessage({ type: "mode", mode: "browse", extra: 1 })).toEqual({
      type: "mode",
      mode: "browse",
    });
  });

  it.each([
    ["not an object", "mode"],
    ["an unknown type", { type: "eval", code: "x" }],
    ["an inherited type", { type: "toString" }],
    ["a bad mode", { type: "mode", mode: "edit" }],
    ["a zero scale", { type: "scale", scale: 0 }],
    ["a huge scale", { type: "scale", scale: 1e9 }],
    ["a point that isn't a number", { type: "probe-at", x: "1", y: 2 }],
    ["an endless point", { type: "place-at", x: Infinity, y: 2 }],
    ["a bad scroll", { type: "scroll", unit: "page", direction: 2 }],
    ["an unsafe route", { type: "navigate", route: "//evil.example/x" }],
    ["an unknown step", { type: "navigate", step: "home" }],
    ["an empty id", { type: "reveal", id: "" }],
  ])("drops %s", (_case, message) => {
    expect(parseParentMessage(message)).toBeNull();
  });

  it.each([
    [
      "too many pins",
      { type: "pins", pins: Array(LIMITS.pins + 1).fill({ id: "c", anchor: ANCHOR }) },
    ],
    ["a long id", { type: "reveal", id: "x".repeat(LIMITS.idLength + 1) }],
    [
      "a long selector",
      { type: "pins", pins: [{ id: "c", anchor: { ...ANCHOR, selector: "a".repeat(1025) } }] },
    ],
    [
      "a long label",
      { type: "pins", pins: [{ id: "c", anchor: { ...ANCHOR, label: "a".repeat(121) } }] },
    ],
    ["a long route", { type: "navigate", route: `/${"a".repeat(LIMITS.routeLength)}` }],
    ["a percent past 100", { type: "pins", pins: [{ id: "c", anchor: { ...ANCHOR, xPct: 101 } }] }],
  ])("drops oversize fields: %s", (_case, message) => {
    expect(parseParentMessage(message)).toBeNull();
  });
});
