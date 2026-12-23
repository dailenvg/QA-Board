import type { AnchorState, PinReport } from "@pinpoint/live-overlay/protocol";
import { describe, expect, it } from "vitest";
import type { Comment } from "@/lib/store/types";
import {
  clampToStage,
  draftPoint,
  edgeMarkers,
  inView,
  isDrawn,
  liveKey,
  mergeReports,
  pinRequests,
  type LivePin,
} from "./live-pins";

const ANCHOR = { selector: "#buy", xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 20 };

const comment = (id: string, live = true): Comment => ({
  id,
  projectId: "p",
  x: 10,
  y: 20,
  body: "b",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  ...(live
    ? {
        live: {
          route: "/pricing",
          anchor: { ...ANCHOR, label: 'button "Buy"' },
          viewport: { width: 1440, height: 900 },
          breakpoint: "desktop" as const,
        },
      }
    : { snapshotId: "s" }),
});

const VIEWPORT = { width: 1000, height: 500 };

const report = (id: string, x: number, y: number, state: AnchorState = "attached"): PinReport => ({
  id,
  x,
  y,
  state,
});

const pin = (id: string, y: number, state: AnchorState = "attached"): LivePin => ({
  comment: comment(id),
  at: { x: 50, y },
  state,
});

describe("liveKey", () => {
  it("keys routes that show the same page alike (D16)", () => {
    expect(liveKey("/pricing/")).toBe("live:/pricing");
    expect(liveKey("/pricing?utm_source=x&plan=pro")).toBe("live:/pricing?plan=pro");
    expect(liveKey("/pricing#faq")).toBe("live:/pricing");
    expect(liveKey("/#/app")).toBe("live:/#/app");
  });
});

describe("pinRequests", () => {
  it("asks the overlay to track live comments only, by id and anchor", () => {
    expect(pinRequests([comment("a"), comment("b", false)])).toEqual([
      { id: "a", anchor: { ...ANCHOR, label: 'button "Buy"' } },
    ]);
  });
});

describe("mergeReports", () => {
  it("puts each reported pin in % of the frame's viewport, with its state", () => {
    const reports = new Map([["a", report("a", 250, 125, "occluded")]]);
    expect(mergeReports([comment("a")], reports, VIEWPORT)).toEqual([
      { comment: comment("a"), at: { x: 25, y: 25 }, state: "occluded" },
    ]);
  });

  it("keeps a pin the overlay hasn't reported pending, never at its stored spot (D33)", () => {
    const [merged] = mergeReports([comment("a")], new Map(), VIEWPORT);
    expect(merged?.state).toBe("pending");
    expect(isDrawn("pending")).toBe(false);
  });

  it("keeps every pin pending before the frame has a size", () => {
    const reports = new Map([["a", report("a", 1, 1)]]);
    expect(mergeReports([comment("a")], reports, { width: 0, height: 0 })[0]?.state).toBe(
      "pending",
    );
  });

  it("draws attached and covered pins only", () => {
    const drawn = (["pending", "attached", "hidden", "occluded", "missing"] as const).filter(
      isDrawn,
    );
    expect(drawn).toEqual(["attached", "occluded"]);
  });

  it("tells pins in view from those scrolled past an edge", () => {
    expect(inView(pin("a", 0))).toBe(true);
    expect(inView(pin("a", 100))).toBe(true);
    expect(inView(pin("a", -0.1))).toBe(false);
    expect(inView(pin("a", 140))).toBe(false);
  });
});

describe("edgeMarkers (U7)", () => {
  it("counts the drawn pins past each edge and names the nearest", () => {
    const markers = edgeMarkers([
      pin("far-above", -300),
      pin("near-above", -20),
      pin("covered-above", -50, "occluded"),
      pin("in-view", 40),
      pin("near-below", 110),
      pin("far-below", 400),
    ]);
    expect(markers.above).toEqual({ count: 3, nearestId: "near-above" });
    expect(markers.below).toEqual({ count: 2, nearestId: "near-below" });
  });

  it("leaves out pins that aren't drawn: hidden, missing, pending", () => {
    const markers = edgeMarkers([
      pin("hidden", -20, "hidden"),
      pin("missing", 140, "missing"),
      pin("pending", 150, "pending"),
    ]);
    expect(markers).toEqual({ above: null, below: null });
  });

  it("has no markers while every pin is in view", () => {
    expect(edgeMarkers([pin("a", 10), pin("b", 90)])).toEqual({ above: null, below: null });
  });
});

describe("clampToStage", () => {
  it("keeps a popover's point on the stage when its pin has gone past an edge (M4)", () => {
    expect(clampToStage({ x: -5, y: 130 })).toEqual({ x: 0, y: 100 });
    expect(clampToStage({ x: 40, y: 60 })).toEqual({ x: 40, y: 60 });
  });
});

describe("draftPoint (U32)", () => {
  const placed = { x: 30, y: 40 };

  it("stays where it was placed until the overlay reports it", () => {
    expect(draftPoint(placed, undefined, VIEWPORT)).toEqual(placed);
    expect(draftPoint(placed, report("d", 100, 100), { width: 0, height: 0 })).toEqual(placed);
  });

  it("follows its element as reported, covered or not, past the edges too", () => {
    expect(draftPoint(placed, report("d", 500, 100), VIEWPORT)).toEqual({ x: 50, y: 20 });
    expect(draftPoint(placed, report("d", 100, -50, "occluded"), VIEWPORT)).toEqual({
      x: 10,
      y: -10,
    });
  });

  it("isn't drawn while its element is gone, hidden or the page is settling", () => {
    expect(draftPoint(placed, report("d", 1, 1, "missing"), VIEWPORT)).toBeNull();
    expect(draftPoint(placed, report("d", 1, 1, "hidden"), VIEWPORT)).toBeNull();
    expect(draftPoint(placed, report("d", 1, 1, "pending"), VIEWPORT)).toBeNull();
  });
});
