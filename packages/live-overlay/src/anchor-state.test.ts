import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { readAnchor } from "./anchor-state";

const VIEWPORT = { width: 1000, height: 800 };
const ANCHOR = { selector: "#cta", xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 20 };

let cta: HTMLElement;
let cover: HTMLElement;
let top: Element | null;
let rendered: MockInstance<HTMLElement["checkVisibility"]>;
let measured: MockInstance<HTMLElement["getBoundingClientRect"]>;

function box(left: number, topEdge: number, width: number, height: number): DOMRect {
  return DOMRect.fromRect({ x: left, y: topEdge, width, height });
}

beforeEach(() => {
  document.body.innerHTML = '<button id="cta"><span>Go</span></button><div id="cover"></div>';
  cta = document.getElementById("cta") as HTMLElement;
  cover = document.getElementById("cover") as HTMLElement;
  measured = vi.spyOn(cta, "getBoundingClientRect").mockReturnValue(box(100, 100, 200, 50));
  rendered = vi.spyOn(cta, "checkVisibility").mockReturnValue(true);
  top = cta;
  vi.spyOn(document, "elementFromPoint").mockImplementation(() => top);
});

const read = (settled = true) => readAnchor(ANCHOR, VIEWPORT, settled, document);

describe("readAnchor (D33)", () => {
  it("is pending until the page settles", () => {
    expect(read(false)).toMatchObject({ state: "pending", x: 200, y: 125 });
  });

  it("is attached at its spot in the element, with something inside it on top", () => {
    expect(read()).toMatchObject({ state: "attached", x: 200, y: 125 });
    top = cta.firstElementChild;
    expect(read().state).toBe("attached");
  });

  it("is hidden when the element isn't rendered or has no box", () => {
    rendered.mockReturnValue(false);
    expect(read().state).toBe("hidden");
    rendered.mockReturnValue(true);
    measured.mockReturnValue(box(0, 0, 0, 0));
    expect(read()).toMatchObject({ state: "hidden", x: 100, y: 160 });
  });

  it("is occluded when something else covers its spot", () => {
    top = cover;
    expect(read().state).toBe("occluded");
  });

  it("looks past the overlay's own markers, which sit on every pin's spot (D14)", () => {
    const markers = document.createElement("squint-live-pins");
    top = markers;
    let under: Element[] = [markers, cta];
    // Every browser has it; happy-dom doesn't.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => under,
    });
    expect(readAnchor(ANCHOR, VIEWPORT, true, document, markers).state).toBe("attached");
    under = [markers, cover, cta];
    expect(readAnchor(ANCHOR, VIEWPORT, true, document, markers).state).toBe("occluded");
  });

  it("is attached, not occluded, when its spot is scrolled out of view", () => {
    measured.mockReturnValue(box(100, -500, 200, 50));
    top = null;
    expect(read()).toMatchObject({ state: "attached", y: -475 });
  });

  it("is missing when the selector matches nothing, at the spot it was placed", () => {
    cta.remove();
    expect(read()).toMatchObject({ state: "missing", x: 100, y: 160, rect: null });
  });

  it("moves through every state and back as the page changes", () => {
    const states = [read(false).state, read().state];
    rendered.mockReturnValue(false);
    states.push(read().state);
    rendered.mockReturnValue(true);
    top = cover;
    states.push(read().state);
    const parent = cta.parentElement;
    cta.remove();
    states.push(read().state);
    parent?.prepend(cta);
    top = cta;
    states.push(read().state);
    expect(states).toEqual(["pending", "attached", "hidden", "occluded", "missing", "attached"]);
  });
});
