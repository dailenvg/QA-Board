import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeFilter, linkIconsByHref, svgsIn } from "./screenshot-nodes";

/** Boxes by element: `data-top` is where each starts, all of them 100 px tall; none without it. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this.getAttribute("data-top");
    return top === null ? new DOMRect() : new DOMRect(0, Number(top), 100, 100);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function filterOf(html: string, exclude: readonly string[] = []) {
  document.body.innerHTML = html;
  const excluded = new Set<Node>(exclude.flatMap((id) => [...document.querySelectorAll(id)]));
  const filter = createNodeFilter(document.documentElement, excluded);
  return (selector: string) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`No ${selector}`);
    return { element: filter(element), words: element.firstChild && filter(element.firstChild) };
  };
}

const BELOW = 5_000;

describe("createNodeFilter", () => {
  it("copies what's on screen with its ancestors, whatever their own boxes", () => {
    const kept = filterOf(`<div id="wrap"><p id="seen" data-top="10">Words</p></div>`);
    expect(kept("#wrap").element).toBe(true);
    expect(kept("#seen")).toEqual({ element: true, words: true });
  });

  it("keeps an off-screen neighbour as an empty box, and nothing in it", () => {
    const kept = filterOf(
      `<p data-top="10">Seen</p><div id="far" data-top="${BELOW}"><p id="in" data-top="${BELOW}">No</p></div>`,
    );
    expect(kept("#far").element).toBe(true);
    expect(kept("#in")).toEqual({ element: false, words: false });
  });

  it("keeps the words of an off-screen part of a line, which hold the rest of it in place", () => {
    const kept = filterOf(
      `<p data-top="10"><span id="above" style="display:inline" data-top="-200">First lines</span> on screen</p>`,
    );
    expect(kept("#above")).toEqual({ element: true, words: true });
  });

  it("keeps a select's options, which have no box", () => {
    const kept = filterOf(`<select data-top="10"><option id="one">One</option></select>`);
    expect(kept("#one")).toEqual({ element: true, words: true });
  });

  it("never copies code, a picture's sources, or what it's told to leave out", () => {
    const kept = filterOf(
      `<noscript id="code" data-top="0">x</noscript><script id="script" type="text/plain">x</script>
       <picture data-top="10"><source id="source"><img id="photo" data-top="10"></picture>
       <div id="pins" data-top="10"></div>`,
      ["#pins"],
    );
    for (const selector of ["#code", "#script", "#source", "#pins"]) {
      expect(kept(selector).element).toBe(false);
    }
    expect(kept("#photo").element).toBe(true);
  });

  it("looks into shadow roots, and keeps their host", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const host = document.querySelector("#host") as Element;
    host.attachShadow({ mode: "open" }).innerHTML = `<p data-top="10">Cookies</p>`;
    const filter = createNodeFilter(document.documentElement, new Set());
    expect(filter(host)).toBe(true);
    expect(filter(host.shadowRoot?.firstChild as Node)).toBe(true);
  });
});

describe("linkIconsByHref", () => {
  it("copies an SVG with its links as href, leaving the page's own as it was", () => {
    document.body.innerHTML = `<svg><use xlink:href="/sprite.svg#icon"></use><use href="#new"></use></svg>`;
    const svg = document.querySelector("svg") as Element;
    const before = document.body.innerHTML;
    const undo = svgsIn(svg).map(linkIconsByHref);
    const copy = svg.cloneNode(true) as Element;
    expect(copy.innerHTML).toBe(`<use href="/sprite.svg#icon"></use><use href="#new"></use>`);
    undo.forEach((step) => step());
    expect(Object.hasOwn(svg, "cloneNode")).toBe(false);
    expect(document.body.innerHTML).toBe(before);
  });
});
