import { describe, expect, it } from "vitest";
import { parseRefresh, rewriteReference, rewriteSrcset } from "./rewrite-url";

const CONTEXT = { upstreamOrigin: "https://site.test", baseUrl: "https://site.test/blog/post" };

describe("rewriteReference", () => {
  it.each([
    ["https://site.test/pricing?plan=pro#faq", "/pricing?plan=pro#faq"],
    ["HTTPS://SITE.TEST/Pricing", "/Pricing"],
    ["https://site.test:443/a", "/a"],
    ["https://site.test", "/"],
    ["//site.test/a", "/a"],
    ["  https://site.test/a  ", "/a"],
    ["https://site.test/a b", "/a%20b"],
    ["https://site.test//evil.example/x", "/.//evil.example/x"],
    ["https:\\\\site.test\\a", "/a"],
  ])("makes %s root-relative", (value, expected) => {
    expect(rewriteReference(value, CONTEXT)).toBe(expected);
  });

  it.each([
    "/pricing",
    "next",
    "../up",
    "?q=1",
    "#section",
    "",
    "data:image/png;base64,AAAA",
    "blob:https://site.test/0b6f-4b2c",
    "javascript:alert(1)",
    "mailto:hi@site.test",
    "https://cdn.example/a.js",
    "http://site.test/a",
    "https://site.test:8443/a",
    "https://sub.site.test/a",
    "//cdn.example/a.js",
  ])("leaves %s as written", (value) => {
    expect(rewriteReference(value, CONTEXT)).toBe(value);
  });
});

describe("rewriteSrcset", () => {
  it("rewrites each candidate and keeps descriptors and spacing", () => {
    expect(
      rewriteSrcset(
        "https://site.test/a.png 1x,https://cdn.example/b.png 2x,\n  https://site.test/c.png   480w",
        CONTEXT,
      ),
    ).toBe("/a.png 1x,https://cdn.example/b.png 2x,\n  /c.png   480w");
  });

  it("handles candidates without descriptors and data URLs with commas", () => {
    expect(rewriteSrcset("https://site.test/a.png, https://site.test/b.png 2x", CONTEXT)).toBe(
      "/a.png, /b.png 2x",
    );
    expect(
      rewriteSrcset("data:image/png;base64,AA,BB 1x, https://site.test/b.png 2x", CONTEXT),
    ).toBe("data:image/png;base64,AA,BB 1x, /b.png 2x");
  });
});

describe("parseRefresh", () => {
  it.each([
    ["5", { delay: "5", url: null }],
    ["5; url=https://site.test/next", { delay: "5; ", url: "https://site.test/next" }],
    ["0;URL='/a b'", { delay: "0;", url: "/a b" }],
    ['3, url="next"', { delay: "3, ", url: "next" }],
    ["0; https://site.test/", { delay: "0; ", url: "https://site.test/" }],
  ])("reads %s", (value, expected) => {
    expect(parseRefresh(value)).toEqual(expected);
  });
});
