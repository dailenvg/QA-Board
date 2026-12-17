import { OVERLAY_MOTION } from "@pinpoint/live-overlay/motion";
import { isSafeRoute as overlayRouteCheck, LIMITS } from "@pinpoint/live-overlay/protocol";
import { describe, expect, it } from "vitest";
import { duration, ease } from "../motion";
import {
  isSafeRoute,
  MAX_LABEL_LENGTH,
  MAX_ROUTE_LENGTH,
  MAX_SELECTOR_LENGTH,
} from "./comment-live";
import { MAX_LIVE_PINS, MAX_OPEN_URL_LENGTH, MAX_PIN_ID_LENGTH } from "./messages";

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
    });
  });

  it("move with lib/motion's tokens (D42)", () => {
    expect(OVERLAY_MOTION).toEqual({ microMs: duration.micro * 1000, easeOut: ease.out });
  });
});
