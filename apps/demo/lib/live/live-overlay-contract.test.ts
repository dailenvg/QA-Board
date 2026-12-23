import { OVERLAY_MOTION } from "@pinpoint/live-overlay/motion";
import { isSafeRoute as overlayRouteCheck, LIMITS } from "@pinpoint/live-overlay/protocol";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PIN_TOKENS } from "@pinpoint/live-overlay/pin-tokens";
import { MARKER_DOT, RESOLVED_MARKER } from "@/components/viewer/live-markers";
import { duration, ease, staggerStep } from "../motion";
import {
  isSafeRoute,
  MAX_LABEL_LENGTH,
  MAX_ROUTE_LENGTH,
  MAX_SELECTOR_LENGTH,
} from "./comment-live";
import {
  MAX_LIVE_PINS,
  MAX_MARKER_LABEL_LENGTH,
  MAX_MARKER_NUMBER_LENGTH,
  MAX_OPEN_URL_LENGTH,
  MAX_PIN_ID_LENGTH,
} from "./messages";

/**
 * The overlay (packages/live-overlay) can't import the app's code, so it
 * keeps copies of a few of its rules. These tests fail when the two drift.
 */

const ROUTES = [
  "/",
  "/pricing",
  "/a//b",
  "/a/./b",
  "/a/../b",
  "/search?q=a%2Fb&x=1#top",
  "/#/app",
  "/%C3%BCber",
  "/ü",
  "/a b",
  "/a%20b",
  "//evil.example/x",
  "/\\evil",
  "/a\\b",
  "https://evil.example/",
  "javascript:alert(1)",
  "pricing",
  "",
  "/a\u0000b",
  "/a\u0085b",
  "/a\tb",
  "/?q= ",
  `/${"a".repeat(MAX_ROUTE_LENGTH - 1)}`,
  `/${"a".repeat(MAX_ROUTE_LENGTH)}`,
];

describe("the overlay's copies of the app's rules", () => {
  it.each(ROUTES.map((route) => [JSON.stringify(route).slice(0, 40), route]))(
    "agree on the route %s",
    (_name, route) => {
      expect(overlayRouteCheck(route)).toBe(isSafeRoute(route));
    },
  );

  it("hold messages to the same caps", () => {
    expect(LIMITS).toMatchObject({
      routeLength: MAX_ROUTE_LENGTH,
      selectorLength: MAX_SELECTOR_LENGTH,
      labelLength: MAX_LABEL_LENGTH,
      pins: MAX_LIVE_PINS,
      idLength: MAX_PIN_ID_LENGTH,
      urlLength: MAX_OPEN_URL_LENGTH,
      numberLength: MAX_MARKER_NUMBER_LENGTH,
      markerLabelLength: MAX_MARKER_LABEL_LENGTH,
    });
  });

  it("move with lib/motion's tokens (D42)", () => {
    expect(OVERLAY_MOTION).toEqual({
      microMs: duration.micro * 1000,
      easeOut: ease.out,
      staggerMs: Math.round(staggerStep * 1000),
    });
  });

  it("color markers as pins are colored", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    const token = (name: string) =>
      css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, "i"))?.[1];
    expect(RESOLVED_MARKER).toEqual({
      fill: token("resolved-pin"),
      ink: token("on-resolved-pin"),
      line: token("resolved-pin-line"),
    });
    expect(MARKER_DOT).toEqual({
      must: token("pin-must"),
      should: token("pin-should"),
      nit: token("pin-nit"),
    });
  });

  it("draw markers in the app's pin tokens (the light theme's, as pins are in both)", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    const token = (name: string) =>
      css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, "i"))?.[1];
    expect(PIN_TOKENS).toEqual({
      band: token("pin-band"),
      halo: token("pin-halo"),
      highlight: token("highlight"),
      focus: token("pin-focus"),
      ghostFill: token("card"),
      ghostInk: token("ink"),
    });
  });
});
