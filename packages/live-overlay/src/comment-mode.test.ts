import { afterEach, describe, expect, it, vi } from "vitest";
import { createCommentMode, TAP_MS, TAP_SLOP_PX } from "./comment-mode";
import type { Outline } from "./outline";
import { fire, openPage, plainEvent, type TestPage } from "./test/page";

let page: TestPage;

afterEach(() => page.close());

function setUp() {
  page = openPage(
    undefined,
    '<a id="link" href="/next">Next</a><form id="form"><button>Send</button></form>' +
      '<squint-live-pins id="markers"></squint-live-pins>',
  );
  let now = 1000;
  const place = vi.fn();
  const pageClick = vi.fn();
  const outline = { follow: vi.fn(), hide: vi.fn(), setScale: vi.fn(), host: () => null };
  const markers = page.doc.getElementById("markers") as HTMLElement;
  const mode = createCommentMode(
    page.win,
    outline satisfies Outline,
    place,
    () => markers,
    () => now,
  );
  const link = page.doc.getElementById("link") as HTMLElement;
  link.addEventListener("click", pageClick);
  const wait = (ms: number) => (now += ms);
  return { mode, doc: page.doc, win: page.win, link, markers, place, pageClick, outline, wait };
}

describe("Comment mode (U5)", () => {
  it("turns a click into a pin and keeps it from the page", () => {
    const { mode, link, place, pageClick } = setUp();
    mode.set(true);
    fire(link, "pointerdown", { clientX: 20, clientY: 30 });
    const click = fire(link, "click", { clientX: 22, clientY: 31 });
    expect(click.defaultPrevented).toBe(true);
    expect(pageClick).not.toHaveBeenCalled();
    expect(place).toHaveBeenCalledExactlyOnceWith(link, { x: 22, y: 31 });
  });

  it("leaves the page alone in Browse mode", () => {
    const { mode, link, place, pageClick } = setUp();
    mode.set(true);
    mode.set(false);
    link.addEventListener("click", (event) => event.preventDefault());
    fire(link, "click");
    expect(pageClick).toHaveBeenCalledOnce();
    expect(place).not.toHaveBeenCalled();
  });

  it(`counts a tap only under ${TAP_SLOP_PX} px and ${TAP_MS} ms: a drag or a scroll places nothing`, () => {
    const { mode, link, place, wait } = setUp();
    mode.set(true);
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    fire(link, "click", { clientX: 0, clientY: TAP_SLOP_PX });
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    wait(TAP_MS);
    fire(link, "click", { clientX: 0, clientY: 0 });
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    fire(link, "pointercancel");
    fire(link, "click", { clientX: 0, clientY: 0 });
    expect(place).not.toHaveBeenCalled();
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    wait(TAP_MS - 1);
    fire(link, "click", { clientX: TAP_SLOP_PX - 1, clientY: 0 });
    expect(place).toHaveBeenCalledOnce();
  });

  it("measures a tap's slop on screen: the parent's scale shrinks a move in the page", () => {
    const { mode, link, place } = setUp();
    mode.set(true);
    mode.setScale(0.5);
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    fire(link, "click", { clientX: 0, clientY: TAP_SLOP_PX * 1.5 });
    expect(place).toHaveBeenCalledOnce();
    mode.setScale(2);
    fire(link, "pointerdown", { clientX: 0, clientY: 0 });
    fire(link, "click", { clientX: 0, clientY: TAP_SLOP_PX / 2 });
    expect(place).toHaveBeenCalledOnce();
  });

  it("never stops touch scrolling: touch and wheel events reach the page untouched", () => {
    const { mode, doc, win } = setUp();
    mode.set(true);
    const touch = plainEvent(win, "touchstart");
    doc.body.dispatchEvent(touch);
    expect(touch.defaultPrevented).toBe(false);
    const wheel = plainEvent(win, "wheel");
    doc.body.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });

  it("holds back form submits, and a click with no pointer places nothing", () => {
    const { mode, doc, win, link, place } = setUp();
    mode.set(true);
    const submit = plainEvent(win, "submit");
    doc.getElementById("form")?.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    fire(link, "click", { detail: 0 });
    expect(place).not.toHaveBeenCalled();
  });

  it("outlines what a mouse hovers, not a finger, and shows a crosshair while on", () => {
    const { mode, doc, link, outline } = setUp();
    mode.set(true);
    expect(doc.documentElement.innerHTML).toContain("cursor:crosshair");
    fire(link, "pointermove", { pointerType: "mouse" });
    fire(link, "pointermove", { pointerType: "touch" });
    expect(outline.follow).toHaveBeenCalledOnce();
    mode.set(false);
    expect(doc.documentElement.innerHTML).not.toContain("cursor:crosshair");
    expect(outline.hide).toHaveBeenCalled();
  });

  it("leaves a press on the overlay's markers to them, so a marker opens its comment", () => {
    const { mode, markers, place, outline } = setUp();
    const marker = vi.fn();
    markers.addEventListener("click", marker);
    mode.set(true);
    fire(markers, "pointerdown", { clientX: 5, clientY: 5 });
    const click = fire(markers, "click", { clientX: 5, clientY: 5 });
    expect(click.defaultPrevented).toBe(false);
    expect(marker).toHaveBeenCalledOnce();
    expect(place).not.toHaveBeenCalled();
    fire(markers, "pointermove", { pointerType: "mouse" });
    expect(outline.follow).not.toHaveBeenCalled();
    expect(outline.hide).toHaveBeenCalled();
  });
});
