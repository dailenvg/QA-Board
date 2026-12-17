import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutline } from "./outline";
import { openPage, type TestPage } from "./test/page";

let page: TestPage;

afterEach(() => page.close());

describe("the outline (U5)", () => {
  it("lives in a host that takes no pointer events, made on first use and put back if removed", () => {
    page = openPage();
    const outline = createOutline(page.win);
    expect(outline.host()).toBeNull();
    outline.show({ x: 10, y: 20, width: 30, height: 40 });
    const host = outline.host() as HTMLElement;
    expect(host.getAttribute("style")).toContain("pointer-events:none!important");
    expect(host.getAttribute("aria-hidden")).toBe("true");
    host.remove();
    outline.show({ x: 0, y: 0, width: 1, height: 1 });
    expect(host.isConnected).toBe(true);
  });

  it("draws a 2 px ring and halo however far the parent scales the frame down", () => {
    page = openPage();
    const attach = vi.spyOn(page.win.HTMLElement.prototype, "attachShadow");
    const outline = createOutline(page.win);
    outline.setScale(0.5);
    outline.show({ x: 10, y: 20, width: 30, height: 40 });
    const root = attach.mock.results[0]?.value as ShadowRoot;
    const ring = root.firstElementChild as HTMLElement;
    expect(ring.style.boxShadow).toBe("0 0 0 4px #0c54cc,0 0 0 8px #fff");
    expect(ring.style.transform).toBe("translate(10px,20px)");
    expect(ring.style.width).toBe("30px");
  });
});
