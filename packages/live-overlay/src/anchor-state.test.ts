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

/** Transparent elements, with the page's real styles: `checkVisibility` isn't stubbed here. */
describe("readAnchor on an element that can't be seen", () => {
  const at = (selector: string) =>
    readAnchor({ ...ANCHOR, selector }, VIEWPORT, true, document).state;
  /** Lays `html` out, each `[id, y]` a 200 by 50 box, with `hit` on top wherever it's asked. */
  const layOut = (html: string, ...boxes: Array<[id: string, y: number]>) => {
    document.body.innerHTML = html;
    for (const [id, y] of boxes) {
      const element = document.getElementById(id) as HTMLElement;
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(box(100, y, 200, 50));
    }
  };
  const byId = (id: string) => document.getElementById(id);

  it("is attached on text further down that fades in on scroll, and all the way through", () => {
    layOut('<p id="fade" style="opacity:0"><b id="word">Text</b></p>', ["fade", 2000]);
    top = null;
    expect(at("#fade")).toBe("attached");
    const fade = byId("fade") as HTMLElement;
    measured = vi.spyOn(fade, "getBoundingClientRect").mockReturnValue(box(100, 700, 200, 50));
    top = byId("word");
    expect(at("#fade")).toBe("attached");
    fade.style.opacity = "0.5";
    expect(at("#fade")).toBe("attached");
    measured.mockReturnValue(box(100, -500, 200, 50));
    fade.style.opacity = "0";
    expect(at("#fade")).toBe("attached");
  });

  it("is attached at the viewport's very edge, where nothing can be hit", () => {
    layOut('<p id="fade" style="opacity:0">Text</p>', ["fade", 774.6]);
    top = null;
    expect(at("#fade")).toBe("attached");
  });

  it("is hidden on a transparent element off to the side, which no edge arrow counts", () => {
    layOut('<nav style="opacity:0"><a id="item">Shop</a></nav>', ["item", 100]);
    const place = vi.spyOn(byId("item") as HTMLElement, "getBoundingClientRect");
    top = null;
    for (const left of [-300, 1100]) {
      place.mockReturnValue(box(left, 100, 200, 50));
      expect(at("#item")).toBe("hidden");
      // Above or below as well, an edge arrow counts it.
      for (const y of [-500, 2000]) {
        place.mockReturnValue(box(left, y, 200, 50));
        expect(at("#item")).toBe("attached");
      }
    }
  });

  it("is attached on an element that isn't transparent, off to the side", () => {
    layOut('<p id="slide">Text</p>', ["slide", 100]);
    const place = vi.spyOn(byId("slide") as HTMLElement, "getBoundingClientRect");
    top = null;
    for (const left of [-300, 1100]) {
      place.mockReturnValue(box(left, 100, 200, 50));
      expect(at("#slide")).toBe("attached");
    }
  });

  it("is attached inside a tall transparent section, in view and out of it", () => {
    layOut('<section style="opacity:0"><p id="inner">Text</p></section>', ["inner", 100]);
    top = byId("inner");
    expect(at("#inner")).toBe("attached");
    layOut('<section style="opacity:0"><p id="inner">Text</p></section>', ["inner", 3000]);
    top = null;
    expect(at("#inner")).toBe("attached");
  });

  it("is attached on a transparent link over a photo, which takes the click", () => {
    layOut(
      '<div><img id="photo"><a id="link" style="opacity:0">Dark roast</a></div>',
      ["photo", 100],
      ["link", 100],
    );
    top = byId("link");
    expect(at("#link")).toBe("attached");
    // Something laid over the link: it can't be seen or pressed there.
    top = byId("photo");
    expect(at("#link")).toBe("hidden");
  });

  it("looks past the overlay's own markers on a transparent element too", () => {
    layOut('<a id="link" style="opacity:0">Dark roast</a><p id="over"></p>', ["link", 100]);
    const markers = document.createElement("squint-live-pins");
    top = markers;
    let under = [markers, byId("link")];
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => under,
    });
    const anchor = { ...ANCHOR, selector: "#link" };
    expect(readAnchor(anchor, VIEWPORT, true, document, markers).state).toBe("attached");
    under = [markers, byId("over"), byId("link")];
    expect(readAnchor(anchor, VIEWPORT, true, document, markers).state).toBe("hidden");
  });

  it.each(["display:none", "visibility:hidden"])(
    "is hidden in a closed menu with %s, wherever it is",
    (style) => {
      for (const y of [100, 3000]) {
        layOut(`<nav style="${style}"><a id="item">Shop</a></nav>`, ["item", y]);
        top = byId("item");
        expect(at("#item")).toBe("hidden");
      }
    },
  );

  it("is hidden in a transparent closed menu that lets clicks through, until it opens", () => {
    layOut(
      '<nav id="menu" style="opacity:0;pointer-events:none"><a id="item">Shop</a></nav><main></main>',
      ["item", 100],
    );
    top = document.querySelector("main");
    expect(at("#item")).toBe("hidden");
    byId("menu")?.removeAttribute("style");
    top = byId("item");
    expect(at("#item")).toBe("attached");
  });

  it("stays on the copy it was placed on, whichever of the two shows", () => {
    layOut(
      '<p id="first" style="display:none">Same words</p><p id="second">Same words</p>',
      ["first", 100],
      ["second", 300],
    );
    top = byId("second");
    expect(readAnchor({ ...ANCHOR, selector: "#first" }, VIEWPORT, true)).toMatchObject({
      state: "hidden",
      y: 125,
    });
    expect(readAnchor({ ...ANCHOR, selector: "#second" }, VIEWPORT, true)).toMatchObject({
      state: "attached",
      y: 325,
    });
    byId("first")?.removeAttribute("style");
    top = byId("first");
    expect(readAnchor({ ...ANCHOR, selector: "#first" }, VIEWPORT, true)).toMatchObject({
      state: "attached",
      y: 125,
    });
  });

  it("goes by the box and what's on top in a browser without checkVisibility", () => {
    layOut('<p id="fade" style="opacity:0">Text</p><p id="over"></p>', ["fade", 100]);
    Object.defineProperty(byId("fade"), "checkVisibility", { value: undefined });
    top = byId("fade");
    expect(at("#fade")).toBe("attached");
    top = byId("over");
    expect(at("#fade")).toBe("occluded");
  });
});
