import { describe, expect, it } from "vitest";
import {
  cleanLabel,
  commentLiveSchema,
  isSafeRoute,
  isStorableText,
  MAX_LABEL_LENGTH,
  MAX_ROUTE_LENGTH,
  normaliseRoute,
  sameRoute,
} from "./comment-live";

const LIVE = {
  route: "/pricing?plan=pro#faq",
  anchor: {
    selector: "#plans > li:nth-child(2)",
    xPct: 10,
    yPct: 20,
    viewportXPct: 30,
    viewportYPct: 40,
  },
  viewport: { width: 1440, height: 900 },
  breakpoint: "desktop",
};

describe("isSafeRoute", () => {
  it("takes a path on the site's own origin, with its query and hash", () => {
    for (const route of ["/", "/pricing", "/pricing?plan=pro#faq", "/a//b", "/%0a", "/#/app"]) {
      expect(isSafeRoute(route), route).toBe(true);
    }
  });

  it("refuses anything a browser could read as another host or another path", () => {
    for (const route of [
      "//evil.example/x",
      "/\\evil",
      "/a\\b",
      "/\n",
      "/a\tb",
      "/a\u007fb",
      "/a/../..//evil",
      "/a/./b",
      "https://evil.example/",
      "javascript:alert(1)",
      "pricing",
      "",
      "/café",
      "/a b",
    ]) {
      expect(isSafeRoute(route), JSON.stringify(route)).toBe(false);
    }
  });

  it("takes up to the longest route", () => {
    expect(isSafeRoute(`/${"a".repeat(MAX_ROUTE_LENGTH - 1)}`)).toBe(true);
    expect(isSafeRoute(`/${"a".repeat(MAX_ROUTE_LENGTH)}`)).toBe(false);
  });
});

describe("normaliseRoute and sameRoute", () => {
  it("trims the trailing slash, but keeps the root", () => {
    expect(normaliseRoute("/pricing/")).toBe("/pricing");
    expect(normaliseRoute("/")).toBe("/");
  });

  it("drops tracking keys, and keeps the other pairs in order and as encoded", () => {
    expect(
      normaliseRoute("/p?b=2&utm_source=x&UTM_Medium=y&gclid=1&fbclid=2&mc_cid=3&a=%20&c"),
    ).toBe("/p?b=2&a=%20&c");
    expect(normaliseRoute("/p?utm_source=x")).toBe("/p");
  });

  it("keeps a hash that routes and drops one that only jumps", () => {
    expect(normaliseRoute("/app#/settings")).toBe("/app#/settings");
    expect(normaliseRoute("/app#!/settings")).toBe("/app#!/settings");
    expect(normaliseRoute("/pricing#faq")).toBe("/pricing");
  });

  it("leaves an unsafe route as it is, so it never matches a page of the site", () => {
    expect(normaliseRoute("//evil.example/x")).toBe("//evil.example/x");
    expect(sameRoute("//evil.example/x", "/x")).toBe(false);
    expect(sameRoute("/\\evil", "/evil")).toBe(false);
  });

  it("tells the same page from another", () => {
    expect(sameRoute("/pricing/?utm_source=ad#faq", "/pricing")).toBe(true);
    expect(sameRoute("/pricing?plan=pro", "/pricing")).toBe(false);
    expect(sameRoute("/Pricing", "/pricing")).toBe(false);
  });
});

describe("cleanLabel", () => {
  it("drops bidi characters and makes control characters and runs of space one space", () => {
    expect(cleanLabel("  Sign\u202e up\n\tnow\u0000! ")).toBe("Sign up now !");
    expect(cleanLabel("\u2066\u200f\u061c")).toBe("");
  });

  it("makes lone surrogates U+FFFD and NUL a space, so the label can always be stored", () => {
    const cleaned = cleanLabel("a\ud800b\udc00c\u0000d \ud83d\ude00");
    expect(cleaned).toBe("a\ufffdb\ufffdc d \ud83d\ude00");
    expect(isStorableText(cleaned)).toBe(true);
    expect(isStorableText("a\ud800")).toBe(false);
    expect(isStorableText("a\u0000")).toBe(false);
  });

  it("cuts to the longest label, never inside a character", () => {
    expect(cleanLabel("a".repeat(MAX_LABEL_LENGTH + 10))).toHaveLength(MAX_LABEL_LENGTH);
    const emoji = cleanLabel("😀".repeat(MAX_LABEL_LENGTH + 1));
    expect(Array.from(emoji)).toHaveLength(MAX_LABEL_LENGTH);
  });
});

describe("commentLiveSchema", () => {
  it("takes a live placement as the overlay reports it", () => {
    expect(commentLiveSchema.parse(LIVE)).toEqual(LIVE);
  });

  it("takes the short strip a sideways phone leaves the site, down to 40px", () => {
    const tall = (height: number) => ({ ...LIVE, viewport: { width: 1440, height } });
    expect(commentLiveSchema.safeParse(tall(40)).success).toBe(true);
    expect(commentLiveSchema.safeParse(tall(39)).success).toBe(false);
  });

  it("cleans the label, and drops it when nothing readable is left", () => {
    const labelled = (label: string) => ({ ...LIVE, anchor: { ...LIVE.anchor, label } });
    expect(commentLiveSchema.parse(labelled(" Buy\u202e now ")).anchor.label).toBe("Buy now");
    expect(commentLiveSchema.parse(labelled("x".repeat(500))).anchor.label).toHaveLength(
      MAX_LABEL_LENGTH,
    );
    expect(commentLiveSchema.parse(labelled("\u200e \n")).anchor.label).toBeUndefined();
    expect(commentLiveSchema.parse(labelled("Buy\ud800\u0000now")).anchor.label).toBe(
      "Buy\ufffd now",
    );
  });

  it("refuses an unsafe route, a long selector, and anything out of bounds", () => {
    const refused = [
      { ...LIVE, route: "//evil.example/x" },
      { ...LIVE, anchor: { ...LIVE.anchor, selector: "" } },
      { ...LIVE, anchor: { ...LIVE.anchor, selector: "a".repeat(1025) } },
      { ...LIVE, anchor: { ...LIVE.anchor, selector: "#a\u0000" } },
      { ...LIVE, anchor: { ...LIVE.anchor, selector: "#a\ud800" } },
      { ...LIVE, anchor: { ...LIVE.anchor, selector: "#a\udc00b" } },
      { ...LIVE, anchor: { ...LIVE.anchor, xPct: 101 } },
      { ...LIVE, anchor: { ...LIVE.anchor, viewportYPct: -1 } },
      { ...LIVE, viewport: { width: 199, height: 900 } },
      { ...LIVE, viewport: { width: 2561, height: 900 } },
      { ...LIVE, viewport: { width: 1440, height: 4001 } },
      { ...LIVE, viewport: { width: 1440.5, height: 900 } },
      { ...LIVE, breakpoint: "watch" },
      { ...LIVE, breakpoint: undefined },
    ];
    for (const live of refused) {
      expect(commentLiveSchema.safeParse(live).success, JSON.stringify(live)).toBe(false);
    }
  });
});
