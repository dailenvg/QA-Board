import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { onSquiggy, type SquiggyEvent } from "./events";
import { forgetLiveSignals, liveFallbackSignal, livePinsLostSignal } from "./live-signals";

let heard: SquiggyEvent[];
let stop: () => void;

beforeEach(() => {
  forgetLiveSignals();
  heard = [];
  stop = onSquiggy((record) => heard.push(record.event));
});

afterEach(() => stop());

describe("liveFallbackSignal (D28)", () => {
  it("tells Squiggy once per visit per reason", () => {
    expect(liveFallbackSignal("timeout")).toBe(true);
    expect(liveFallbackSignal("timeout")).toBe(false);
    expect(liveFallbackSignal("unreachable")).toBe(true);
    expect(heard).toEqual([{ type: "live-fallback" }, { type: "live-fallback" }]);
  });
});

describe("livePinsLostSignal (D28)", () => {
  it("tells Squiggy once per page, however its route is written", () => {
    expect(livePinsLostSignal("p1", "/pricing")).toBe(true);
    expect(livePinsLostSignal("p1", "/pricing/?utm_source=mail")).toBe(false);
    expect(livePinsLostSignal("p1", "/about")).toBe(true);
    expect(livePinsLostSignal("p2", "/pricing")).toBe(true);
    expect(heard).toHaveLength(3);
    expect(heard.every((event) => event.type === "live-pins-lost")).toBe(true);
  });
});
