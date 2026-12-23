import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutline } from "./outline";
import { openPage, type TestPage } from "./test/page";

let page: TestPage;

/** An element in the page whose box is `rect`, for the outline to follow. */
function box(on: TestPage, rect: { x: number; y: number; width: number; height: number }) {
  const element = on.doc.createElement("div");
  on.doc.body.appendChild(element);
  vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => DOMRect.fromRect(rect));
  return element;
}

/** The ring in the outline's shadow root, from `attachShadow`'s spy. */
function ringOf(attach: { mock: { results: Array<{ value: unknown }> } }) {
  return (attach.mock.results[0]?.value as ShadowRoot).firstElementChild as HTMLElement;
}

afterEach(() => page.close());

describe("the outline (U5)", () => {
  it("lives in a host that takes no pointer events, made on first use and put back if removed", () => {
    page = openPage();
    const outline = createOutline(page.win);
    expect(outline.host()).toBeNull();
    outline.follow(box(page, { x: 10, y: 20, width: 30, height: 40 }));
    const host = outline.host() as HTMLElement;
    expect(host.getAttribute("style")).toContain("pointer-events:none!important");
    expect(host.getAttribute("aria-hidden")).toBe("true");
    host.remove();
    outline.follow(box(page, { x: 0, y: 0, width: 1, height: 1 }));
    expect(host.isConnected).toBe(true);
  });

  it("draws a 2 px ring and halo however far the parent scales the frame down", () => {
    page = openPage();
    const attach = vi.spyOn(page.win.HTMLElement.prototype, "attachShadow");
    const outline = createOutline(page.win);
    outline.setScale(0.5);
    outline.follow(box(page, { x: 10, y: 20, width: 30, height: 40 }));
    const ring = ringOf(attach);
    expect(ring.style.boxShadow).toBe("0 0 0 4px #0c54cc,0 0 0 8px #fff");
    expect(ring.style.transform).toBe("translate(10px,20px)");
    expect(ring.style.width).toBe("30px");
  });

  it("follows its element as the page scrolls, and goes when the element does", () => {
    page = openPage();
    const attach = vi.spyOn(page.win.HTMLElement.prototype, "attachShadow");
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(page.win, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const outline = createOutline(page.win);
    const rect = { x: 10, y: 200, width: 30, height: 40 };
    const element = box(page, rect);
    outline.follow(element);
    const ring = ringOf(attach);
    expect(ring.style.transform).toBe("translate(10px,200px)");

    rect.y = 80;
    page.win.dispatchEvent(new page.win.Event("scroll"));
    page.win.dispatchEvent(new page.win.Event("scroll"));
    expect(frames).toHaveLength(1);
    frames.shift()?.(0);
    expect(ring.style.transform).toBe("translate(10px,80px)");

    element.remove();
    page.win.dispatchEvent(new page.win.Event("scroll"));
    frames.shift()?.(0);
    expect(ring.style.opacity).toBe("0");
    page.win.dispatchEvent(new page.win.Event("scroll"));
    expect(frames).toHaveLength(0);
  });
});
