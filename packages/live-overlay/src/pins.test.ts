import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackPins } from "./pins";
import type { OverlayMessage } from "./protocol";
import { openPage, plainEvent, type TestPage } from "./test/page";

const ANCHOR = { selector: "#cta", xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 20 };

let page: TestPage;
let posted: OverlayMessage[];
let settled: boolean;
let ctaTop: number;

beforeEach(() => {
  page = openPage(undefined, '<button id="cta">Go</button>');
  const cta = page.doc.getElementById("cta") as HTMLElement;
  ctaTop = 100;
  vi.spyOn(cta, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 100, y: ctaTop, width: 200, height: 50 }),
  );
  vi.spyOn(cta, "checkVisibility").mockReturnValue(true);
  vi.spyOn(page.doc, "elementFromPoint").mockImplementation(() => cta);
  posted = [];
  settled = true;
});

afterEach(() => page.close());

const track = () =>
  trackPins(
    page.win,
    (message) => posted.push(message),
    () => settled,
  );

function scrollTo(y: number) {
  Object.defineProperty(page.win, "scrollY", { value: y, configurable: true });
  page.doc.dispatchEvent(plainEvent(page.win, "scroll", false));
}

describe("trackPins (M4)", () => {
  it("reports each pin's place and state", () => {
    track().setPins([
      { id: "c1", anchor: ANCHOR },
      { id: "c2", anchor: { ...ANCHOR, selector: "#gone" } },
    ]);
    expect(posted).toEqual([
      {
        type: "pins",
        pins: [
          { id: "c1", x: 200, y: 125, state: "attached" },
          { id: "c2", x: 100, y: 160, state: "missing" },
        ],
      },
    ]);
  });

  it("reports again only when something moved or changed state", () => {
    const tracker = track();
    settled = false;
    tracker.setPins([{ id: "c1", anchor: ANCHOR }]);
    tracker.refresh();
    settled = true;
    tracker.refresh();
    ctaTop = 60;
    tracker.refresh();
    expect(posted.map((message) => message.type === "pins" && message.pins[0])).toEqual([
      { id: "c1", x: 200, y: 125, state: "pending" },
      { id: "c1", x: 200, y: 125, state: "attached" },
      { id: "c1", x: 200, y: 85, state: "attached" },
    ]);
  });

  it("hands each report to the markers too, and nothing more on a scroll alone", () => {
    const heard: unknown[] = [];
    trackPins(
      page.win,
      (message) => posted.push(message),
      () => settled,
      { onReport: (reports) => heard.push(reports) },
    ).setPins([{ id: "c1", anchor: ANCHOR }]);
    expect(heard).toEqual([[{ id: "c1", x: 200, y: 125, state: "attached" }]]);
    posted.length = 0;
    scrollTo(120);
    expect(posted).toEqual([]);
  });

  it("stops watching once the pins are gone, and says so", () => {
    const tracker = track();
    tracker.setPins([{ id: "c1", anchor: ANCHOR }]);
    tracker.setPins([]);
    expect(posted[posted.length - 1]).toEqual({ type: "pins", pins: [] });
    posted.length = 0;
    scrollTo(50);
    expect(posted).toEqual([]);
  });

  it("finds a pin by id", () => {
    const tracker = track();
    tracker.setPins([{ id: "c1", anchor: ANCHOR }]);
    expect(tracker.find("c1")?.anchor).toEqual(ANCHOR);
    expect(tracker.find("c9")).toBeUndefined();
  });
});
