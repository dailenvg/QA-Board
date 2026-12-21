import type { IncomingHttpHeaders } from "node:http";
import { describe, expect, it } from "vitest";
import {
  cachePolicy,
  liveSecurityHeaders,
  proxyResponseHeaders,
  rewriteLinkHeader,
  rewriteRefreshHeader,
} from "./response-headers";

const APP = "https://squintreview.app";
const CONTEXT = { upstreamOrigin: "https://site.test", baseUrl: "https://site.test/docs/page" };

function headersFor(upstream: IncomingHttpHeaders, transformed = false): Headers {
  return proxyResponseHeaders(upstream, {
    appOrigin: APP,
    upstreamOrigin: CONTEXT.upstreamOrigin,
    upstreamUrl: CONTEXT.baseUrl,
    transformed,
  });
}

describe("proxyResponseHeaders", () => {
  it("drops what the proxy decides for itself", () => {
    const headers = headersFor({
      "content-security-policy": "frame-ancestors 'none'",
      "content-security-policy-report-only": "default-src 'self'",
      "x-frame-options": "DENY",
      "set-cookie": ["a=1", "b=2"],
      "strict-transport-security": "max-age=63072000",
      "clear-site-data": '"cookies", "storage"',
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
      "report-to": "{}",
      "reporting-endpoints": 'a="https://r.example"',
      nel: "{}",
      "alt-svc": 'h3=":443"',
      "www-authenticate": 'Basic realm="staging"',
      "referrer-policy": "unsafe-url",
      "origin-agent-cluster": "?0",
      "service-worker-allowed": "/",
      "content-type": "image/png",
      etag: '"v1"',
    });
    expect([...headers.keys()].sort()).toEqual([
      "cache-control",
      "content-security-policy",
      "content-type",
      "etag",
      "origin-agent-cluster",
      "referrer-policy",
      "x-content-type-options",
      "x-robots-tag",
    ]);
  });

  it("adds framing by the app only, no referrer, noindex, nosniff and its own isolation", () => {
    const headers = headersFor({ "content-type": "text/html" });
    expect(headers.get("content-security-policy")).toBe(`frame-ancestors 'self' ${APP}`);
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("origin-agent-cluster")).toBe("?1");
  });

  it("drops hop-by-hop headers, including those Connection names", () => {
    const headers = headersFor({
      connection: "close, x-secret-hop",
      "x-secret-hop": "1",
      "keep-alive": "timeout=5",
      "transfer-encoding": "chunked",
      "x-kept": "1",
    });
    expect(headers.has("x-secret-hop")).toBe(false);
    expect(headers.has("keep-alive")).toBe(false);
    expect(headers.has("transfer-encoding")).toBe(false);
    expect(headers.get("x-kept")).toBe("1");
  });

  it("drops encoding and length on a rewritten body and says UTF-8", () => {
    const upstream = {
      "content-type": "text/html; charset=Shift_JIS",
      "content-encoding": "gzip",
      "content-length": "120",
      "accept-ranges": "bytes",
    };
    const rewritten = headersFor(upstream, true);
    expect(rewritten.get("content-type")).toBe("text/html; charset=utf-8");
    expect(rewritten.has("content-encoding")).toBe(false);
    expect(rewritten.has("content-length")).toBe(false);
    expect(rewritten.has("accept-ranges")).toBe(false);
    const passed = headersFor(upstream, false);
    expect(passed.get("content-encoding")).toBe("gzip");
    expect(passed.get("content-length")).toBe("120");
  });

  it("rewrites Location to the upstream origin as root-relative", () => {
    const location = (value: string) => headersFor({ location: value }).get("location");
    expect(location("https://site.test/login?next=%2F#top")).toBe("/login?next=%2F#top");
    expect(location("//site.test/x")).toBe("/x");
    expect(location("/already/relative")).toBe("/already/relative");
    expect(location("sibling")).toBe("sibling");
    expect(location("https://site.test//evil.example/x")).toBe("/.//evil.example/x");
    expect(location("http://[bad")).toBeNull();
  });

  it.each([
    "https://idp.example/authorize",
    "//evil.example/x",
    "/\\evil.example/x",
    "javascript:alert(1)",
    "http://site.test/x",
    "blob:https://site.test/0b6f",
  ])("drops a Location off the upstream origin: %s", (value) => {
    expect(headersFor({ location: value }).has("location")).toBe(false);
  });

  it("rewrites Refresh to the upstream origin and drops it to anywhere else (N5)", () => {
    expect(headersFor({ refresh: "5; url=https://site.test/next" }).get("refresh")).toBe(
      "5; url=/next",
    );
    expect(headersFor({ refresh: "0;URL='other'" }).get("refresh")).toBe("0; url=/docs/other");
    expect(headersFor({ refresh: "0; url=https://evil.example/" }).has("refresh")).toBe(false);
    expect(headersFor({ refresh: "30" }).get("refresh")).toBe("30");
  });

  it("rewrites Link URLs and removes referrerpolicy params (B2)", () => {
    const link = headersFor({
      link: '<https://site.test/app.css>; rel=preload; as=style; referrerpolicy=unsafe-url, <https://cdn.example/f.woff2>; rel=preload; ReferrerPolicy="unsafe-url"',
    }).get("link");
    expect(link).toBe(
      "</app.css>; rel=preload; as=style, <https://cdn.example/f.woff2>; rel=preload",
    );
  });

  it("refuses an app origin that isn't one", () => {
    expect(() => liveSecurityHeaders("https://app.example; script-src *")).toThrow();
    expect(() => liveSecurityHeaders("https://app.example/path")).toThrow();
    expect(() => liveSecurityHeaders("javascript:alert(1)")).toThrow();
  });
});

describe("rewriteLinkHeader", () => {
  it("keeps commas inside URLs and quoted params", () => {
    expect(
      rewriteLinkHeader('<https://site.test/a,b.css>; rel=preload; title="x, y"', CONTEXT),
    ).toBe('</a,b.css>; rel=preload; title="x, y"');
  });

  it("removes the extended referrerpolicy* form too (RFC 8187)", () => {
    expect(
      rewriteLinkHeader(
        "<https://site.test/a.css>; rel=preload; referrerpolicy*=UTF-8''unsafe-url; as=style",
        CONTEXT,
      ),
    ).toBe("</a.css>; rel=preload; as=style");
  });

  it("rewrites imagesrcset", () => {
    expect(
      rewriteLinkHeader(
        '<https://site.test/a.png>; rel=preload; as=image; imagesrcset="https://site.test/a.png 1x, https://site.test/b.png 2x"',
        CONTEXT,
      ),
    ).toBe('</a.png>; rel=preload; as=image; imagesrcset="/a.png 1x, /b.png 2x"');
  });
});

describe("rewriteRefreshHeader", () => {
  it("keeps a refresh with no URL", () => {
    expect(rewriteRefreshHeader("10", CONTEXT)).toBe("10");
  });
});

describe("cachePolicy", () => {
  it.each([
    ["text/html; charset=utf-8", "public, max-age=600", "no-store"],
    ["text/css", "public, max-age=31536000, immutable", "private, max-age=3600"],
    ["text/css", "max-age=120", "private, max-age=120"],
    ["image/png", undefined, "private, max-age=0"],
    ["image/png", "no-store", "no-store"],
    ["image/png", "no-cache", "private, no-cache"],
  ])("%s with %s → %s", (contentType, upstream, expected) => {
    expect(cachePolicy(contentType, upstream)).toBe(expected);
  });
});
