import { describe, expect, it } from "vitest";
import {
  captureUsesSiteAccess,
  liveDomain,
  liveLocalUpstream,
  projectAuthKey,
  siteAccessAvailable,
} from "./live-config";

/** Production as it's set up: the app on squintreview.app. */
const PRODUCTION = { VERCEL_ENV: "production", AUTH_URL: "https://squintreview.app" };
/** Off Vercel, as local development and the e2e server run: the app wherever AUTH_URL says. */
const LOCAL = { AUTH_URL: "http://127.0.0.1:3100", NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100" };

const KEY = Buffer.alloc(32, 9).toString("base64");
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

describe("liveDomain", () => {
  it("takes a subdomain set aside for live websites, over https, lower case", () => {
    for (const value of [
      "live.squintreview.app",
      " LIVE.SquintReview.app ",
      "a.live.squintreview.app",
      "squint-live.example",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toEqual({
        protocol: "https:",
        host: value.trim().toLowerCase(),
      });
    }
  });

  it("is null when it's unset or blank", () => {
    for (const value of [undefined, "", "   "]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value })).toBeNull();
    }
  });

  it("refuses the app's own host, a parent of it, and its www space", () => {
    for (const value of [
      "squintreview.app",
      "app",
      "www.squintreview.app",
      "x.www.squintreview.app",
      "t1.x.www.squintreview.app",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    // The production domain is the app's wherever this runs, AUTH_URL or not.
    expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: "www.squintreview.app" })).toBeNull();
    expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: "live.squintreview.app" })?.host).toBe(
      "live.squintreview.app",
    );
  });

  it("weighs the app's site URL and auth URL the same way as its production domain", () => {
    const site = { ...PRODUCTION, NEXT_PUBLIC_SITE_URL: "https://squint.example" };
    for (const value of ["squint.example", "www.squint.example", "x.www.squint.example"]) {
      expect(liveDomain({ ...site, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    expect(liveDomain({ ...site, SQUINT_LIVE_DOMAIN: "live.squint.example" })?.host).toBe(
      "live.squint.example",
    );
    const auth = { AUTH_URL: "https://review.agency.example" };
    for (const value of ["agency.example", "review.agency.example", "www.review.agency.example"]) {
      expect(liveDomain({ ...auth, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    for (const value of ["live.agency.example", "live.review.agency.example"]) {
      expect(liveDomain({ ...auth, SQUINT_LIVE_DOMAIN: value })?.host, value).toBe(value);
    }
    // A subdomain of a preview's deployment host sits under a shared hosting suffix.
    const preview = { VERCEL_ENV: "preview", VERCEL_URL: "squint-abc123.vercel.app" };
    expect(
      liveDomain({ ...preview, SQUINT_LIVE_DOMAIN: "live.squint-abc123.vercel.app" }),
    ).toBeNull();
    // Being a subdomain of one of the app's hosts doesn't excuse being the parent of another.
    const nested = { ...PRODUCTION, AUTH_URL: "https://review.live.squintreview.app" };
    expect(liveDomain({ ...nested, SQUINT_LIVE_DOMAIN: "live.squintreview.app" })).toBeNull();
  });

  it("refuses the website's domain and every subdomain of it", () => {
    for (const value of [
      "squintreview.com",
      "SquintReview.com",
      "www.squintreview.com",
      "live.squintreview.com",
      "a.b.squintreview.com",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: "squintreview.com.example" })).toEqual({
      protocol: "https:",
      host: "squintreview.com.example",
    });
  });

  it("refuses an obvious public suffix, and any host under a shared hosting one", () => {
    for (const value of [
      "vercel.app",
      "squint-live.vercel.app",
      "t1.squint.vercel.app",
      "squint.vercel.dev",
      "squint.now.sh",
      "squint.netlify.app",
      "squint.pages.dev",
      "squint.github.io",
      "squint.herokuapp.com",
      "co.uk",
      "com.au",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    for (const value of ["live.agency.co.uk", "agency.com.au", "live.squint.example"]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value })?.host, value).toBe(value);
    }
  });

  it("refuses what isn't a host name: schemes, paths, ports, addresses, single labels", () => {
    for (const value of [
      "https://live.squintreview.app",
      "live.squintreview.app/",
      "live.squintreview.app:443",
      "user@live.squintreview.app",
      "*.live.squintreview.app",
      "live..squintreview.app",
      "-live.squintreview.app",
      "live_proxy.squintreview.app",
      "203.0.113.9",
      "[::1]",
      "com",
      `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.example`,
      // What the URL parser reads as an IPv4 address, or rewrites.
      "1.0x7f",
      "live.0x7f000001",
      "live.0x",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
  });

  it("takes internationalized names written in valid punycode, up to the longest", () => {
    // 189 characters: room for a 63-character ticket label and its dot in front.
    const longest = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(43)}.xn--mnchen-3ya.de`;
    for (const value of [
      "live.xn--mnchen-3ya.de", // live.münchen.de
      "live.xn--wgv71a119e.xn--r8jz45g.example", // live.日本語.例え.example
      "xn--9s9h.example", // 🦊.example
      longest,
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value })?.host, value).toBe(value);
    }
    expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: `c${longest}` })).toBeNull();
    // Lower cased first, so upper case digits are read as the label they spell.
    expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: "LIVE.XN--MNCHEN-3YA.DE" })?.host).toBe(
      "live.xn--mnchen-3ya.de",
    );
  });

  it("refuses punycode that's malformed, non-canonical or disallowed, on any Node version", () => {
    for (const value of [
      // Decodes to a name starting with a combining mark (newer URL parsers let it through).
      "xn--squntreview-xyz.app",
      // Doesn't decode, or decodes to a control character.
      "live.xn--ab-cd.app",
      `live.xn--${"9".repeat(40)}.app`,
      "live.xn--a.app",
      // Decodes to plain ASCII, `abc` (which always ends the label in a hyphen).
      "live.xn--abc-.app",
      // Decodes to é not in NFC, to upper case, and to compatibility characters NFKC maps.
      "live.xn--ecole-6ed.app",
      "live.xn--mnchen-psa.de",
      "live.xn--a-ecp.app",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
  });

  it("takes localhost:<port> and its subdomains over http, only off Vercel production", () => {
    for (const value of ["localhost:3100", "live.localhost:3100", "a.live.localhost:3100"]) {
      expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: value }), value).toEqual({
        protocol: "http:",
        host: value,
      });
      expect(
        liveDomain({ ...LOCAL, VERCEL_ENV: "preview", SQUINT_LIVE_DOMAIN: value }),
        value,
      ).toEqual({ protocol: "http:", host: value });
      expect(
        liveDomain({ ...LOCAL, VERCEL_ENV: "production", SQUINT_LIVE_DOMAIN: value }),
        value,
      ).toBeNull();
    }
    for (const value of [
      "localhost",
      "live.localhost",
      "localhost:0",
      "localhost:70000",
      "http://localhost:3100",
      "http://live.localhost:3100",
      ".localhost:3100",
      "live..localhost:3100",
      "-live.localhost:3100",
      "live_x.localhost:3100",
      // Not what a browser sends as Host: a port with a leading zero, and http's default port.
      "live.localhost:03100",
      "localhost:03100",
      "live.localhost:80",
      "localhost:80",
      // Too long once a ticket's label goes in front, counting `.localhost` itself.
      `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(58)}.localhost:3100`,
    ]) {
      expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    // Just within the length, counting `.localhost`.
    const longest = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(57)}.localhost:3100`;
    expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: longest })?.host).toBe(longest);
    // Never https: a name under localhost isn't a public one, on production least of all.
    expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: "live.localhost" })).toBeNull();
  });

  it("treats localhost as the app's host while the app is on it, whatever the ports", () => {
    for (const env of [{}, { AUTH_URL: "http://localhost:3000" }]) {
      for (const value of ["localhost:3100", "www.localhost:3100"]) {
        expect(liveDomain({ ...env, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
      }
      expect(liveDomain({ ...env, SQUINT_LIVE_DOMAIN: "live.localhost:3000" })).toEqual({
        protocol: "http:",
        host: "live.localhost:3000",
      });
    }
  });
});

describe("projectAuthKey", () => {
  it("takes 32 bytes of base64, padded or not, around white space", () => {
    expect(projectAuthKey({ PROJECT_AUTH_KEY: KEY })).toEqual(new Uint8Array(32).fill(9));
    expect(projectAuthKey({ PROJECT_AUTH_KEY: ` ${KEY.replace(/=$/, "")}\n` })).toHaveLength(32);
  });

  it("refuses any other length, anything that isn't base64, and a non-canonical last character", () => {
    const encoded = (bytes: number) => Buffer.alloc(bytes, 9).toString("base64");
    // The last character carries 2 spare bits: set one, and it decodes to the same 32 bytes.
    const last = BASE64.indexOf(KEY.charAt(42));
    const stray = `${KEY.slice(0, 42)}${BASE64.charAt(last | 1)}=`;
    for (const value of [
      undefined,
      "",
      encoded(31),
      encoded(33),
      Buffer.alloc(32, 0xff).toString("base64url"),
      "k".repeat(44),
      stray,
    ]) {
      expect(projectAuthKey({ PROJECT_AUTH_KEY: value }), String(value)).toBeNull();
    }
  });
});

describe("siteAccessAvailable and captureUsesSiteAccess", () => {
  it("offers site access only with the flag on and a usable key", () => {
    expect(siteAccessAvailable({ PROJECT_AUTH_KEY: KEY }, true)).toBe(true);
    expect(siteAccessAvailable({ PROJECT_AUTH_KEY: KEY }, false)).toBe(false);
    expect(siteAccessAvailable({ PROJECT_AUTH_KEY: "short" }, true)).toBe(false);
    expect(siteAccessAvailable({}, true)).toBe(false);
  });

  it("uses site access only for captures this server runs", () => {
    expect(captureUsesSiteAccess({})).toBe(true);
    expect(captureUsesSiteAccess({ SQUINT_CAPTURE_URL: "https://capture.example" })).toBe(false);
  });
});

describe("liveLocalUpstream (Playwright only)", () => {
  const E2E = { ...LOCAL, SQUINT_LIVE_DOMAIN: "live.localhost:3100" };
  const STUB = "http://127.0.0.1:3102";

  it("names the e2e stub's origin with a local live domain, off Vercel", () => {
    expect(liveLocalUpstream({ ...E2E, SQUINT_LIVE_ALLOW_LOCAL: STUB })).toBe(STUB);
    expect(liveLocalUpstream({ ...E2E, SQUINT_LIVE_ALLOW_LOCAL: ` ${STUB} ` })).toBe(STUB);
  });

  it("is null anywhere on Vercel, previews and development included", () => {
    for (const vercel of [
      { VERCEL: "1" },
      { VERCEL_ENV: "production" },
      { VERCEL_ENV: "preview" },
      { VERCEL_ENV: "development" },
    ]) {
      const env = { ...E2E, ...vercel, SQUINT_LIVE_ALLOW_LOCAL: STUB };
      expect(liveLocalUpstream(env), JSON.stringify(vercel)).toBeNull();
    }
  });

  it("is null unless the live domain is a local one over http", () => {
    for (const domain of [undefined, "live.squintreview.app", "live.example.test"]) {
      const env = { ...LOCAL, SQUINT_LIVE_DOMAIN: domain, SQUINT_LIVE_ALLOW_LOCAL: STUB };
      expect(liveLocalUpstream(env), String(domain)).toBeNull();
    }
  });

  it("takes exactly http://127.0.0.1:<port> and nothing wider", () => {
    for (const value of [
      undefined,
      "",
      "1",
      "true",
      "http://127.0.0.1",
      "http://127.0.0.1:80",
      "http://127.0.0.1:3102/",
      "http://127.0.0.1:3102/x",
      "https://127.0.0.1:3102",
      "http://localhost:3102",
      "http://[::1]:3102",
      "http://10.0.0.7:3102",
      "http://169.254.169.254:8080",
      "http://127.0.0.1:99999",
      "http://user@127.0.0.1:3102",
    ]) {
      expect(
        liveLocalUpstream({ ...E2E, SQUINT_LIVE_ALLOW_LOCAL: value }),
        String(value),
      ).toBeNull();
    }
  });
});
