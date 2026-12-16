import { describe, expect, it } from "vitest";
import { upstreamRequestHeaders } from "./request-headers";

const OPTIONS = {
  ticketOrigin: "https://tabcdefghijklmnopqrstuvwxyz.live.squintreview.app",
  upstreamOrigin: "https://site.test",
};

function forward(init: Record<string, string>) {
  return upstreamRequestHeaders(new Headers(init), OPTIONS);
}

/** Headers that fail the test if the Cookie header is read, or the whole set is walked. */
class CookieTrap extends Headers {
  override get(name: string): string | null {
    if (name.toLowerCase() === "cookie") throw new Error("read the Cookie header");
    return super.get(name);
  }
  override entries(): HeadersIterator<[string, string]> {
    throw new Error("walked every header");
  }
  override forEach(): void {
    throw new Error("walked every header");
  }
}

describe("upstreamRequestHeaders", () => {
  it("forwards what the page needs", () => {
    expect(
      forward({
        accept: "text/html",
        "accept-language": "en-GB",
        "user-agent": "Browser/1",
        "if-none-match": '"abc"',
        "content-type": "application/json",
        rsc: "1",
        "x-csrf-token": "t",
      }),
    ).toEqual({
      accept: "text/html",
      "accept-language": "en-GB",
      "user-agent": "Browser/1",
      "if-none-match": '"abc"',
      "content-type": "application/json",
      rsc: "1",
      "x-csrf-token": "t",
    });
  });

  it("never forwards credentials, proxy or viewer headers", () => {
    const sent = forward({
      cookie: "session=1",
      authorization: "Bearer secret",
      "proxy-authorization": "Basic x",
      "proxy-connection": "keep-alive",
      "x-forwarded-for": "203.0.113.9",
      "x-forwarded-host": "tabc.live.squintreview.app",
      "x-forwarded-proto": "https",
      forwarded: "for=203.0.113.9",
      "x-real-ip": "203.0.113.9",
      "x-vercel-ip-country": "GB",
      "x-vercel-forwarded-for": "203.0.113.9",
      "x-vercel-protection-bypass": "from-the-page",
      host: "tabc.live.squintreview.app",
      connection: "keep-alive",
      "service-worker": "script",
    });
    expect(sent).toEqual({});
  });

  it("ignores a 15 KB Cookie without ever reading it (R21a)", () => {
    const incoming = new CookieTrap({ cookie: "x".repeat(15 * 1024), accept: "*/*" });
    expect(upstreamRequestHeaders(incoming, OPTIONS)).toEqual({ accept: "*/*" });
  });

  it("moves the ticket's Origin to the upstream origin", () => {
    expect(forward({ origin: OPTIONS.ticketOrigin }).origin).toBe("https://site.test");
    expect(forward({ origin: "null" }).origin).toBe("null");
    expect(forward({ origin: "https://pay.example" }).origin).toBe("https://pay.example");
  });

  it("moves a ticket Referer to the upstream origin and drops any other", () => {
    expect(forward({ referer: `${OPTIONS.ticketOrigin}/pricing?plan=pro` }).referer).toBe(
      "https://site.test/pricing?plan=pro",
    );
    expect(forward({ referer: "https://elsewhere.example/" }).referer).toBeUndefined();
    expect(forward({ referer: "not a url" }).referer).toBeUndefined();
  });

  it.each([
    ["same-site", "cross-site"],
    ["same-origin", "same-origin"],
    ["cross-site", "cross-site"],
    ["none", "none"],
  ])(
    "sends Sec-Fetch-Site %s as %s: same-site means the app or another ticket",
    (sent, forwarded) => {
      expect(forward({ "sec-fetch-site": sent })["sec-fetch-site"]).toBe(forwarded);
    },
  );

  it("asks only for encodings the proxy can decode", () => {
    expect(forward({ "accept-encoding": "gzip, deflate, br, zstd" })["accept-encoding"]).toBe(
      "gzip, deflate, br",
    );
    expect(forward({ "accept-encoding": "zstd" })["accept-encoding"]).toBe("identity");
    expect(forward({})["accept-encoding"]).toBeUndefined();
  });
});
