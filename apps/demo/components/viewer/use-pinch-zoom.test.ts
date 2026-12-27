// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Zoom } from "./stage-zoom";
import { usePinchZoom } from "./use-pinch-zoom";

/*
 * What the browser is asked not to do, and when: Chromium keeps the page still and presses nothing
 * by itself (e2e/pinch-zoom.spec.ts), where Safari has to be asked.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let area: HTMLElement;
let design: HTMLElement;
let popover: HTMLElement;
let host: HTMLElement;
let root: Root;
const zoom: { current: Zoom } = { current: "fit" };
const follow = vi.fn((next: Zoom) => {
  zoom.current = next;
});
const land = vi.fn();

function Harness() {
  usePinchZoom({
    scroller: { current: area },
    surface: { current: design },
    width: { current: 1000 },
    zoom,
    enabled: true,
    follow,
    land,
  });
  return null;
}

const finger = (identifier: number, target: Element, clientX: number) => ({
  identifier,
  target,
  clientX,
  clientY: 100,
});

/** Fires `type` on the design with `touches` on the screen; whether the browser was held back. */
function fire(type: string, touches: ReturnType<typeof finger>[] = [], cancelable = true) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable }), { touches });
  design.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  document.body.innerHTML =
    '<main><div><i></i><div role="dialog"><b></b></div></div></main><section></section>';
  area = document.querySelector("main")!;
  design = document.querySelector("main > div")!;
  popover = document.querySelector("b")!;
  host = document.querySelector("section")!;
  design.getBoundingClientRect = () => new DOMRect(0, 0, 240, 900);
  zoom.current = "fit";
  follow.mockClear();
  land.mockClear();
  root = createRoot(host);
  act(() => root.render(createElement(Harness)));
});

afterEach(() => act(() => root.unmount()));

describe("two fingers on the design", () => {
  it("are the browser's while there's one, and the design's from the second to the last", () => {
    const [left, right] = [finger(1, design, 50), finger(2, design, 150)];
    expect(fire("touchstart", [left])).toBe(false);
    expect(fire("touchmove", [left])).toBe(false);
    // A Mac's trackpad pinch, with no pinch of ours.
    expect(fire("gesturestart")).toBe(false);
    expect(fire("touchstart", [left, right])).toBe(true);
    expect(fire("gesturestart")).toBe(true);
    // Twice as far apart, past the 16 px that don't zoom: (100 + 16) * 2.
    expect(fire("touchmove", [left, finger(2, design, 282)])).toBe(true);
    // One finger off: drawn and announced, and the one left presses nothing.
    expect(fire("touchend", [left])).toBe(true);
    expect(follow).toHaveBeenLastCalledWith(0.48, expect.anything());
    expect(land).toHaveBeenCalledOnce();
    expect(fire("touchend")).toBe(true);
    // The next tap is a tap.
    expect(fire("touchstart", [left])).toBe(false);
    expect(fire("touchend")).toBe(false);
  });

  it("still zoom once the browser scrolls and no longer asks", () => {
    const [left, right] = [finger(1, design, 50), finger(2, design, 150)];
    fire("touchstart", [left, right], false);
    fire("touchmove", [left, finger(2, design, 250)], false);
    fire("touchend", [], false);
    expect(follow).toHaveBeenCalledOnce();
  });

  it("only scroll while they drift apart a little", () => {
    const scrollBy = vi.fn();
    area.scrollBy = scrollBy;
    fire("touchstart", [finger(1, design, 50), finger(2, design, 150)]);
    fire("touchmove", [finger(1, design, 80), finger(2, design, 190)]);
    fire("touchend");
    expect(scrollBy).toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
    expect(land).not.toHaveBeenCalled();
  });

  it("say nothing when they end where they started", () => {
    fire("touchstart", [finger(1, design, 50), finger(2, design, 150)]);
    fire("touchend");
    expect(follow).not.toHaveBeenCalled();
    expect(land).not.toHaveBeenCalled();
  });

  it("are the browser's when either is on a popover or the composer", () => {
    const [left, right] = [finger(1, design, 50), finger(2, popover, 150)];
    expect(fire("touchstart", [left, right])).toBe(false);
    expect(fire("touchmove", [left, right])).toBe(false);
    expect(fire("gesturestart")).toBe(false);
    expect(fire("touchend")).toBe(false);
  });
});
