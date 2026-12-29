import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDefinitions } from "./screenshot-definitions";

/** Boxes, but for what's in an element with `data-hidden`. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest("[data-hidden]") ? [] : [new DOMRect()]) as unknown as DOMRectList;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function copyOf(html: string): Element {
  const copy = document.createElement("html");
  copy.innerHTML = `<body>${html}</body>`;
  return copy;
}

/** How many of each id the copy has. */
const counts = (copy: Element, ...ids: string[]) =>
  ids.map((id) => copy.querySelectorAll(`#${id}`).length);

describe("addDefinitions", () => {
  it("adds the symbols, gradients, clips and masks a copy draws from, once each", () => {
    document.body.innerHTML = `
      <div data-hidden><svg><symbol id="icon"></symbol><symbol id="older"></symbol></svg></div>
      <svg><linearGradient id="shade" href="#tones"></linearGradient><linearGradient id="tones"></linearGradient>
        <clipPath id="cut"></clipPath><mask id="veil"></mask><symbol id="unused"></symbol></svg>`;
    const copy = copyOf(
      `<svg><use href="#icon"></use><use xlink:href="#older"></use><rect fill="url(#shade)" mask="url(#veil)"></rect></svg>
       <svg><use href="#icon"></use></svg><div style='clip-path: url("#cut")'></div>`,
    );
    addDefinitions(copy, [document]);
    expect(counts(copy, "icon", "older", "shade", "tones", "cut", "veil", "unused")).toEqual([
      1, 1, 1, 1, 1, 1, 0,
    ]);
  });

  it("keeps what's hidden hidden, as a gradient there isn't drawn on the page either", () => {
    document.body.innerHTML = `
      <div data-hidden><svg><linearGradient id="hidden"></linearGradient></svg></div>
      <svg><linearGradient id="shown"></linearGradient></svg>`;
    const copy = copyOf(
      `<svg><rect fill="url(#hidden)"></rect><rect fill="url(#shown)"></rect></svg>`,
    );
    addDefinitions(copy, [document]);
    const display = (id: string) => copy.querySelector(`#${id}`)?.closest("svg")?.style.display;
    expect([display("hidden"), display("shown")]).toEqual(["none", "block"]);
  });

  it("finds a shadow root's own, and never adds what the copy has or a link's target", () => {
    document.body.innerHTML = `<main id="top"></main><div id="host"></div><svg><symbol id="here"></symbol></svg>`;
    const root = (document.querySelector("#host") as Element).attachShadow({ mode: "open" });
    root.innerHTML = `<svg><symbol id="inner"></symbol></svg>`;
    const copy = copyOf(
      `<a href="#top">Up</a><svg><symbol id="here"></symbol><use href="#here"></use><use href="#inner"></use></svg>`,
    );
    addDefinitions(copy, [document, root]);
    expect(counts(copy, "top", "here", "inner")).toEqual([0, 1, 1]);
  });
});
