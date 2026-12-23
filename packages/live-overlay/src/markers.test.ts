import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMENT_HIT_SIZE, createMarkers, MARKER_SIZE, type Markers } from "./markers";
import { OVERLAY_MOTION } from "./motion";
import type { MarkerLook, OverlayMessage, PinReport } from "./protocol";
import { openPage, type TestPage } from "./test/page";

const LOOK: MarkerLook = {
  id: "c1",
  number: "3",
  label: "Comment 3",
  fill: "#e03b9d",
  ink: "#fdfdfd",
};

let page: TestPage;
let posted: OverlayMessage[];
let markers: Markers;
let root: ShadowRoot;

function prefersReduced(reduce: boolean) {
  page.win.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("reduce"),
  })) as unknown as typeof page.win.matchMedia;
}

function open(reduce = true) {
  page = openPage();
  prefersReduced(reduce);
  posted = [];
  const attach = vi.spyOn(page.win.HTMLElement.prototype, "attachShadow");
  markers = createMarkers(page.win, (message) => posted.push(message));
  return () => attach.mock.results[attach.mock.results.length - 1]?.value as ShadowRoot;
}

function set(looks: MarkerLook[], view: Partial<{ selected: string; expanded: string }> = {}) {
  markers.set({
    type: "markers",
    markers: looks,
    selected: view.selected ?? null,
    expanded: view.expanded ?? null,
    hidden: false,
  });
}

const report = (patch: Partial<PinReport> = {}): PinReport => ({
  id: "c1",
  x: 200,
  y: 300,
  state: "attached",
  ...patch,
});

function button(id = "c1"): HTMLButtonElement {
  return root.querySelector(`[data-pin-id="${id}"]`) as HTMLButtonElement;
}

const shown = (id = "c1") => button(id).classList.contains("v");

beforeEach(() => {
  const shadow = open();
  set([LOOK]);
  root = shadow();
});

afterEach(() => page.close());

describe("the markers (D14)", () => {
  it("live in a closed shadow root on a host only the markers take pointer events in", () => {
    const host = markers.host() as HTMLElement;
    expect(host.shadowRoot).toBeNull();
    expect(host.getAttribute("style")).toContain("pointer-events:none!important");
    expect(host.getAttribute("style")).toContain("z-index:2147483647!important");
    expect(root.querySelector("style")?.textContent).toContain("pointer-events:auto");
  });

  it("grow their hit area to 44 px in Comment mode, the marker drawn kept at 32", () => {
    const css = root.querySelector("style")?.textContent ?? "";
    const inset = (MARKER_SIZE - COMMENT_HIT_SIZE) / 2;
    expect(css).toContain(`.l.c button::before{content:"";position:absolute;inset:${inset}px}`);
    const layer = root.querySelector(".l") as HTMLElement;
    markers.setMode(true);
    expect(layer.classList.contains("c")).toBe(true);
    markers.setMode(false);
    expect(layer.classList.contains("c")).toBe(false);
  });

  it("grows on hover only where there's real hover, and gives under a press", () => {
    const css = root.querySelector("style")?.textContent ?? "";
    // The growing :hover rules sit in the (hover:hover) block: none outside a media query.
    const block = /@media \(hover:hover\)\{((?:[^{}]*\{[^{}]*\})*)\}/.exec(css)?.[1] ?? "";
    expect(block).toContain("button:hover{scale:1.08}");
    expect(block).toContain("button.s:hover{scale:1.18}");
    expect(css.replace(/@media \([^)]*\)\{(?:[^{}]*\{[^{}]*\})*\}/g, "")).not.toContain(":hover");
    expect(css).toContain("button:active,button.s:active{scale:.97}");
  });

  it("makes its closed root at the start, out of the page until the first markers", async () => {
    await page.close();
    page = openPage();
    const attach = vi.spyOn(page.win.HTMLElement.prototype, "attachShadow");
    attach.mockClear();
    const early = createMarkers(page.win, () => {});
    expect(attach).toHaveBeenCalledTimes(1);
    expect(early.host().isConnected).toBe(false);
    // A page's later patch never sees the host or a marker go in. (Only `insertBefore` is
    // watched: happy-dom's own runs through `appendChild`, which a browser's doesn't.)
    const insertBefore = vi.spyOn(page.win.Node.prototype, "insertBefore");
    try {
      early.set({
        type: "markers",
        markers: [LOOK],
        selected: null,
        expanded: null,
        hidden: false,
      });
      expect(early.host().isConnected).toBe(true);
      expect(attach).toHaveBeenCalledTimes(1);
      expect(insertBefore).not.toHaveBeenCalled();
    } finally {
      insertBefore.mockRestore();
    }
  });

  it("draws an attached pin's marker with its tip on the point, 32 px on screen", () => {
    expect(shown()).toBe(false);
    markers.setScale(0.5);
    markers.place([report()]);
    const marker = button();
    expect(shown()).toBe(true);
    expect(marker.style.left).toBe("200px");
    expect(marker.style.top).toBe(`${300 - MARKER_SIZE}px`);
    expect(marker.style.transform).toBe("scale(2)");
    expect(marker.style.getPropertyValue("--fill")).toBe(LOOK.fill);
    expect(marker.getAttribute("aria-label")).toBe(LOOK.label);
    expect(marker.getAttribute("aria-expanded")).toBe("false");
    expect(marker.textContent).toBe("3");
  });

  it("keeps labels and numbers as text", () => {
    const label = '<img src=x onerror="alert(1)">';
    set([{ ...LOOK, label, number: "<b>" }]);
    markers.place([report()]);
    expect(button().getAttribute("aria-label")).toBe(label);
    expect(button().textContent).toBe("<b>");
    expect(root.querySelector("img, b")).toBeNull();
  });

  it("dashes a covered pin, and shows none for hidden, missing or pending ones", () => {
    markers.place([report({ state: "occluded" })]);
    expect(button().dataset.look).toBe("covered");
    expect(button().classList.contains("d")).toBe(true);
    for (const state of ["hidden", "missing", "pending"] as const) {
      markers.place([report({ state })]);
      expect(shown()).toBe(false);
      expect(button().classList.contains("x")).toBe(true);
    }
  });

  it("shows a selected missing pin as a ghost, where it was placed in the viewport", () => {
    set([LOOK], { selected: "c1" });
    markers.place([report({ state: "missing", x: 40, y: 90 })]);
    const marker = button();
    expect(shown()).toBe(true);
    expect(marker.dataset.look).toBe("ghost");
    expect(marker.classList.contains("g")).toBe(true);
    expect(marker.classList.contains("s")).toBe(true);
    expect(marker.style.left).toBe("40px");
  });

  it("asks the parent to open a marker's popover, and lets one that's open close", () => {
    const pageHeard = vi.fn();
    page.doc.addEventListener("click", pageHeard);
    markers.place([report()]);
    button().click();
    expect(posted).toEqual([{ type: "pin-select", id: "c1" }]);
    expect(pageHeard).not.toHaveBeenCalled();
    set([LOOK], { expanded: "c1" });
    expect(button().getAttribute("aria-expanded")).toBe("true");
    button().click();
    expect(posted).toHaveLength(1);
  });

  it("takes focus back on a shown marker only, and says whether it did", () => {
    expect(markers.focus("c1")).toBe(false);
    expect(root.activeElement).toBeNull();
    expect(markers.focus("unknown")).toBe(false);
    markers.place([report()]);
    expect(markers.focus("c1")).toBe(true);
    expect(root.activeElement).toBe(button());
    button().blur();
    markers.set({ type: "markers", markers: [LOOK], selected: null, expanded: null, hidden: true });
    expect(markers.focus("c1")).toBe(false);
  });

  it("hides them all for Hide pins, and drops a pin the parent no longer sends", () => {
    markers.place([report(), report({ id: "c2" })]);
    markers.set({
      type: "markers",
      markers: [LOOK],
      selected: null,
      expanded: null,
      hidden: true,
    });
    expect(root.querySelector(".l")?.classList.contains("h")).toBe(true);
    expect(button("c2")).toBeNull();
  });

  it("keeps the pins' order, which is their Tab order", () => {
    const second = { ...LOOK, id: "c2", number: "4" };
    set([second, LOOK]);
    const ids = () => Array.from(root.querySelectorAll("button"), (marker) => marker.dataset.pinId);
    expect(ids()).toEqual(["c2", "c1"]);
    set([LOOK, second]);
    expect(ids()).toEqual(["c1", "c2"]);
  });

  it("staggers markers that come in together, and fades one out before it goes", async () => {
    await page.close();
    const shadow = open(false);
    set([LOOK, { ...LOOK, id: "c2" }]);
    root = shadow();
    markers.place([report(), report({ id: "c2" })]);
    expect(button("c1").style.transitionDelay).toBe("");
    expect(button("c2").style.transitionDelay).toBe(`${OVERLAY_MOTION.staggerMs}ms,0ms`);
    markers.place([report()]);
    expect(button("c2").classList.contains("x")).toBe(false);
    await new Promise((done) => page.win.setTimeout(done, OVERLAY_MOTION.microMs + 20));
    expect(button("c2").classList.contains("x")).toBe(true);
  });
});
