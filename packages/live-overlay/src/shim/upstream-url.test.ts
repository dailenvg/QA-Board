import { describe, expect, it } from "vitest";
import { relativeToUpstream, rewriteInput } from "./upstream-url";

const UPSTREAM = "https://acme.example";
const BASE = "https://tabc.live.squintreview.app/shop/";

describe("relativeToUpstream (D2)", () => {
  it("makes the site's own absolute URLs relative", () => {
    expect(relativeToUpstream("https://acme.example/api/items?x=1#a", UPSTREAM, BASE)).toBe(
      "/api/items?x=1#a",
    );
    expect(relativeToUpstream("//acme.example/x", UPSTREAM, BASE)).toBe("/x");
    expect(relativeToUpstream("HTTPS://ACME.EXAMPLE:443/x", UPSTREAM, BASE)).toBe("/x");
  });

  it.each([
    "http://acme.example/x",
    "https://acme.example:8443/x",
    "https://www.acme.example/x",
    "https://acme.example.evil.example/x",
    "https://cdn.example/x",
    "/relative",
    "relative",
    "data:text/plain,hi",
    "javascript:alert(1)",
  ])("leaves %s alone", (url) => {
    expect(relativeToUpstream(url, UPSTREAM, BASE)).toBe(url);
  });

  it("rewrites strings and URL objects, and nothing else", () => {
    expect(rewriteInput(new URL("https://acme.example/a"), UPSTREAM, BASE)).toBe("/a");
    expect(rewriteInput("https://acme.example/a", UPSTREAM, BASE)).toBe("/a");
    const other = { toString: () => "https://acme.example/a" };
    expect(rewriteInput(other, UPSTREAM, BASE)).toBe(other);
    expect(rewriteInput(undefined, UPSTREAM, BASE)).toBeUndefined();
  });
});
