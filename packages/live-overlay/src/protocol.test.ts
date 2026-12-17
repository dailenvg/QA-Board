import { describe, expect, it } from "vitest";
import { isSafeRoute, LIMITS } from "./protocol";

describe("isSafeRoute", () => {
  it.each(["/", "/pricing", "/a//b", "/search?q=a%2Fb#top", "/#/app/route", "/%C3%BCber"])(
    "takes %s",
    (route) => expect(isSafeRoute(route)).toBe(true),
  );

  it.each([
    "",
    "pricing",
    "//evil.example/x",
    "/\\evil",
    "/a\\b",
    "https://evil.example/",
    "javascript:alert(1)",
    "/a\nb",
    "/a/../b",
    "/a b",
    `/${"a".repeat(LIMITS.routeLength)}`,
  ])("refuses %j", (route) => expect(isSafeRoute(route)).toBe(false));
});
