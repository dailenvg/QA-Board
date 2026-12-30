import { MAX_SCREENSHOT_BYTES } from "@pinpoint/widget";
import { describe, expect, it } from "vitest";
import { proxyErrorReason, type InterstitialKind } from "../live-proxy/interstitial";
import {
  MAX_LIVE_PINS,
  MAX_MARKER_LABEL_LENGTH,
  overlayMessageSchema,
  parentMessageSchema,
  PROXY_ERROR_REASONS,
  readFrameMessage,
} from "./messages";

const TICKET = "https://tabc.live.squintreview.app";
const frame = {} as Window;
const ANCHOR = { selector: "#cta", xPct: 10, yPct: 20, viewportXPct: 30, viewportYPct: 40 };

const event = (data: unknown, origin = TICKET, source: unknown = frame) =>
  ({ data, origin, source }) as MessageEvent;

describe("readFrameMessage", () => {
  it("reads a message from the viewer's own frame on the ticket's origin", () => {
    expect(readFrameMessage(event({ type: "route", route: "/pricing" }), frame, TICKET)).toEqual({
      type: "route",
      route: "/pricing",
    });
  });

  it("drops a message from the wrong origin", () => {
    for (const origin of ["https://evil.example", "https://squintreview.app", "null"]) {
      expect(readFrameMessage(event({ type: "ready" }, origin), frame, TICKET)).toBeNull();
    }
  });

  it("drops a message from the wrong source, or with no frame yet", () => {
    expect(readFrameMessage(event({ type: "ready" }, TICKET, {}), frame, TICKET)).toBeNull();
    expect(readFrameMessage(event({ type: "ready" }, TICKET, null), frame, TICKET)).toBeNull();
    expect(readFrameMessage(event({ type: "ready" }), null, TICKET)).toBeNull();
  });

  it("drops what isn't a message", () => {
    for (const data of [
      null,
      "ready",
      { type: "eval" },
      { type: "route", route: "//evil.example" },
    ]) {
      expect(readFrameMessage(event(data), frame, TICKET)).toBeNull();
    }
  });

  it("takes an interstitial's proxy-error, for every reason it can post", () => {
    const kinds: InterstitialKind[] = [
      "left-site",
      "too-large",
      "timeout",
      "blocked",
      "session-expired",
    ];
    for (const kind of kinds) {
      for (const guest of [false, true]) {
        const reason = proxyErrorReason(kind, guest);
        expect(PROXY_ERROR_REASONS).toContain(reason);
        expect(readFrameMessage(event({ type: "proxy-error", reason }), frame, TICKET)).toEqual({
          type: "proxy-error",
          reason,
        });
      }
    }
  });

  it("takes an interstitial's Go back and its new tab, http(s) only", () => {
    expect(readFrameMessage(event({ type: "go-back" }), frame, TICKET)).toEqual({
      type: "go-back",
    });
    const open = { type: "open", url: "https://idp.example/login" };
    expect(readFrameMessage(event(open), frame, TICKET)).toEqual(open);
    expect(
      readFrameMessage(event({ type: "open", url: "javascript:alert(1)" }), frame, TICKET),
    ).toBeNull();
  });
});

describe("overlayMessageSchema", () => {
  it.each([
    { type: "ready" },
    { type: "settled" },
    { type: "navigating" },
    { type: "pins", pins: [{ id: "c1", x: 10, y: -20, state: "occluded" }] },
    { type: "pin-select", id: "c1" },
    { type: "focus-missed" },
    { type: "probe-result", label: 'button "Go"', rect: { x: 1, y: 2, width: 3, height: 4 } },
    { type: "probe-result", none: true },
    {
      type: "pin-placed",
      anchor: { ...ANCHOR, label: 'link "Pricing"' },
      route: "/pricing",
      viewport: { width: 1440, height: 900 },
    },
    { type: "key", key: "Escape" },
    { type: "pointerdown" },
    { type: "open", url: "https://acme.example/pricing" },
    { type: "capture-result", failed: true },
    { type: "capture-result", id: 3, failed: true, reason: "too-large" },
  ])("takes $type", (message) => {
    expect(overlayMessageSchema.parse(message)).toEqual(message);
  });

  it("takes a PNG's bytes within the screenshot budget", () => {
    const bytes = new Uint8Array([0x89, 0x50]);
    expect(overlayMessageSchema.parse({ type: "capture-result", bytes })).toEqual({
      type: "capture-result",
      bytes,
    });
  });

  it("takes a pin placed in a strip 40px tall, and none shorter", () => {
    const placed = (height: number) => ({
      type: "pin-placed",
      anchor: ANCHOR,
      route: "/",
      viewport: { width: 1440, height },
    });
    expect(overlayMessageSchema.safeParse(placed(40)).success).toBe(true);
    expect(overlayMessageSchema.safeParse(placed(39)).success).toBe(false);
  });

  it("cleans labels from the page (M6)", () => {
    const placed = overlayMessageSchema.parse({
      type: "pin-placed",
      anchor: { ...ANCHOR, label: '  button ‮\u0000 "Go"  ' },
      route: "/",
      viewport: { width: 390, height: 844 },
    });
    expect(placed).toMatchObject({ anchor: { label: 'button "Go"' } });
  });

  it.each([
    [
      "too many pins",
      {
        type: "pins",
        pins: Array(MAX_LIVE_PINS + 1).fill({ id: "c", x: 0, y: 0, state: "attached" }),
      },
    ],
    [
      "a long pin id",
      { type: "pins", pins: [{ id: "c".repeat(65), x: 0, y: 0, state: "attached" }] },
    ],
    [
      "an endless coordinate",
      { type: "pins", pins: [{ id: "c", x: Infinity, y: 0, state: "attached" }] },
    ],
    ["a huge coordinate", { type: "pins", pins: [{ id: "c", x: 1e9, y: 0, state: "attached" }] }],
    ["a long picked id", { type: "pin-select", id: "c".repeat(65) }],
    [
      "a long label",
      { type: "probe-result", label: "a".repeat(481), rect: { x: 0, y: 0, width: 0, height: 0 } },
    ],
    [
      "a long selector",
      {
        type: "pin-placed",
        anchor: { ...ANCHOR, selector: "a".repeat(1025) },
        route: "/",
        viewport: { width: 390, height: 844 },
      },
    ],
    ["a long route", { type: "route", route: `/${"a".repeat(2048)}` }],
    ["a long URL", { type: "open", url: `https://acme.example/${"a".repeat(2048)}` }],
    [
      "a crop past the budget",
      { type: "capture-result", bytes: new Uint8Array(MAX_SCREENSHOT_BYTES + 1) },
    ],
    ["an empty crop", { type: "capture-result", bytes: new Uint8Array(0) }],
  ])("refuses oversize fields: %s", (_case, message) => {
    expect(overlayMessageSchema.safeParse(message).success).toBe(false);
  });

  it.each([
    ["an unsafe route", { type: "route", route: "//evil.example/x" }],
    ["a new tab that isn't on the web", { type: "open", url: "javascript:alert(1)" }],
    ["an unknown key", { type: "key", key: "Delete" }],
    ["a scroll, which markers in the page made needless (D14)", { type: "scroll", dy: -120 }],
    ["an unknown state", { type: "pins", pins: [{ id: "c", x: 0, y: 0, state: "gone" }] }],
    [
      "a viewport no breakpoint has",
      { type: "pin-placed", anchor: ANCHOR, route: "/", viewport: { width: 10, height: 10 } },
    ],
    ["a reason in words", { type: "capture-result", failed: true, reason: "<b>Call us</b>" }],
    ["bytes that aren't bytes", { type: "capture-result", bytes: "iVBOR" }],
  ])("refuses %s", (_case, message) => {
    expect(overlayMessageSchema.safeParse(message).success).toBe(false);
  });
});

const MARKER = {
  id: "c1",
  number: "3",
  label: "Comment 3",
  fill: "#e03b9d",
  ink: "#fdfdfd",
};
const MARKERS = {
  type: "markers",
  markers: [MARKER],
  selected: null,
  expanded: null,
  hidden: false,
};

describe("parentMessageSchema", () => {
  it.each([
    { type: "mode", mode: "comment" },
    { type: "scale", scale: 0.42 },
    { type: "pins", pins: [{ id: "c1", anchor: ANCHOR }] },
    { type: "probe-at", x: 10, y: 20 },
    { type: "probe-clear" },
    { type: "place-at", x: 10, y: 20 },
    { type: "scroll", unit: "end", direction: 1 },
    { type: "reveal", id: "c1" },
    { type: "reveal", id: "c1", bottomInset: 320 },
    { type: "focus-pin", id: "c1" },
    { type: "navigate", route: "/pricing" },
    { type: "navigate", step: "reload" },
    { type: "capture" },
    { type: "capture", id: 3 },
    { ...MARKERS },
    {
      ...MARKERS,
      markers: [{ ...MARKER, line: "#004132", dot: "#bd001d", lock: true }],
      selected: "c1",
      expanded: "c1",
      hidden: true,
    },
  ])("takes $type", (message) => {
    expect(parentMessageSchema.parse(message)).toEqual(message);
  });

  it.each([
    ["a route that leaves the site", { type: "navigate", route: "https://evil.example/" }],
    ["a zero scale", { type: "scale", scale: 0 }],
    ["a negative reveal inset", { type: "reveal", id: "c1", bottomInset: -5 }],
    [
      "too many pins",
      { type: "pins", pins: Array(MAX_LIVE_PINS + 1).fill({ id: "c", anchor: ANCHOR }) },
    ],
    ["a bad direction", { type: "scroll", unit: "page", direction: 0 }],
    ["a marker color that isn't #rrggbb", { ...MARKERS, markers: [{ ...MARKER, fill: "red" }] }],
    [
      "a long marker label",
      { ...MARKERS, markers: [{ ...MARKER, label: "a".repeat(MAX_MARKER_LABEL_LENGTH + 1) }] },
    ],
    ["a long marker number", { ...MARKERS, markers: [{ ...MARKER, number: "123456789" }] }],
    ["markers with no Hide pins", { ...MARKERS, hidden: undefined }],
  ])("refuses %s", (_case, message) => {
    expect(parentMessageSchema.safeParse(message).success).toBe(false);
  });
});
