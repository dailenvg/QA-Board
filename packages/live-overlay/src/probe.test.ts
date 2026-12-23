import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementAt, probe, scrollPage } from "./probe";
import type { OverlayMessage } from "./protocol";
import { openPage, type TestPage } from "./test/page";

let page: TestPage;
let posted: OverlayMessage[];
const outline = { follow: vi.fn(), hide: vi.fn(), setScale: vi.fn(), host: () => null };

beforeEach(() => {
  page = openPage(undefined, '<button id="cta">Start free trial</button>');
  posted = [];
});

afterEach(() => page.close());

describe("probe (M3)", () => {
  it("answers with the element's label and box, and outlines it", () => {
    const cta = page.doc.getElementById("cta") as HTMLElement;
    vi.spyOn(page.doc, "elementFromPoint").mockReturnValue(cta);
    vi.spyOn(cta, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 10, y: 20, width: 30, height: 40 }),
    );
    probe(page.doc, { x: 15, y: 25 }, outline, (message) => posted.push(message));
    const rect = { x: 10, y: 20, width: 30, height: 40 };
    expect(posted).toEqual([{ type: "probe-result", label: 'button "Start free trial"', rect }]);
    expect(outline.follow).toHaveBeenCalledWith(cta);
  });

  it("answers none where there's nothing but the page's root", () => {
    vi.spyOn(page.doc, "elementFromPoint").mockReturnValue(page.doc.documentElement);
    probe(page.doc, { x: 5, y: 5 }, outline, (message) => posted.push(message));
    expect(posted).toEqual([{ type: "probe-result", none: true }]);
    expect(outline.hide).toHaveBeenCalled();
    expect(elementAt(page.doc, { x: 5, y: 5 })).toBeNull();
  });

  it("looks past the overlay's markers to the page's element under them", () => {
    const cta = page.doc.getElementById("cta") as HTMLElement;
    const markers = page.doc.createElement("squint-live-pins");
    page.doc.documentElement.append(markers);
    vi.spyOn(page.doc, "elementFromPoint").mockReturnValue(markers);
    // happy-dom has no elementsFromPoint.
    Object.defineProperty(page.doc, "elementsFromPoint", {
      configurable: true,
      value: () => [markers, cta, page.doc.body],
    });
    vi.spyOn(cta, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ width: 10 }));
    expect(elementAt(page.doc, { x: 15, y: 25 }, markers)).toBe(cta);
    probe(page.doc, { x: 15, y: 25 }, outline, (message) => posted.push(message), markers);
    expect(posted).toEqual([
      expect.objectContaining({ type: "probe-result", label: 'button "Start free trial"' }),
    ]);
  });
});

describe("scrollPage (M3)", () => {
  it("pages, and goes home and to the end", () => {
    const scrollBy = vi.spyOn(page.win, "scrollBy").mockImplementation(() => undefined);
    const scrollTo = vi.spyOn(page.win, "scrollTo").mockImplementation(() => undefined);
    Object.defineProperty(page.doc.documentElement, "scrollHeight", { value: 5000 });
    scrollPage(page.win, "page", 1);
    scrollPage(page.win, "page", -1);
    scrollPage(page.win, "home", 1);
    scrollPage(page.win, "end", 1);
    const tops = (calls: unknown[][]) => calls.map(([options]) => (options as ScrollToOptions).top);
    expect(tops(scrollBy.mock.calls)).toEqual([720, -720]);
    expect(tops(scrollTo.mock.calls)).toEqual([0, 5000]);
  });
});
