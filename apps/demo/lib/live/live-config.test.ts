import { describe, expect, it } from "vitest";
import {
  captureUsesSiteAccess,
  liveDomain,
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
  it("takes a host name apart from the app's, over https, lower case", () => {
    for (const value of [
      "live.squintreview.com",
      " LIVE.SquintReview.com ",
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

  it("refuses the app's own host, a parent of it, and a subdomain of it", () => {
    for (const value of [
      "squintreview.app",
      "app",
      "x.squintreview.app",
      "t1.x.squintreview.app",
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    // The production domain is the app's wherever this runs, AUTH_URL or not.
    expect(liveDomain({ SQUINT_LIVE_DOMAIN: "x.squintreview.app", ...LOCAL })).toBeNull();
    // The app's other origins count too: its site URL, and its auth URL when that's elsewhere.
    const elsewhere = { ...PRODUCTION, NEXT_PUBLIC_SITE_URL: "https://squint.example" };
    expect(liveDomain({ ...elsewhere, SQUINT_LIVE_DOMAIN: "live.squint.example" })).toBeNull();
    expect(liveDomain({ ...elsewhere, SQUINT_LIVE_DOMAIN: "squint.example" })).toBeNull();
    const authElsewhere = { AUTH_URL: "https://review.agency.example" };
    expect(liveDomain({ ...authElsewhere, SQUINT_LIVE_DOMAIN: "agency.example" })).toBeNull();
    expect(liveDomain({ ...authElsewhere, SQUINT_LIVE_DOMAIN: "live.agency.example" })).toEqual({
      protocol: "https:",
      host: "live.agency.example",
    });
  });

  it("refuses the app's old hosts and their parents, but not their subdomains", () => {
    for (const value of ["squintreview.com", "www.squintreview.com", "SquintReview.com"]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
    for (const value of ["live.squintreview.com", "live.www.squintreview.com"]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value })?.host, value).toBe(value);
    }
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
      "https://live.squintreview.com",
      "live.squintreview.com/",
      "live.squintreview.com:443",
      "user@live.squintreview.com",
      "*.live.squintreview.com",
      "live..squintreview.com",
      "-live.squintreview.com",
      "live_proxy.squintreview.com",
      "203.0.113.9",
      "[::1]",
      "com",
      `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.example`,
    ]) {
      expect(liveDomain({ ...PRODUCTION, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
  });

  it("takes localhost:<port> over http, only off Vercel production", () => {
    expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: "localhost:3100" })).toEqual({
      protocol: "http:",
      host: "localhost:3100",
    });
    expect(
      liveDomain({ ...LOCAL, VERCEL_ENV: "preview", SQUINT_LIVE_DOMAIN: "localhost:3100" }),
    ).toEqual({ protocol: "http:", host: "localhost:3100" });
    expect(
      liveDomain({ ...LOCAL, VERCEL_ENV: "production", SQUINT_LIVE_DOMAIN: "localhost:3100" }),
    ).toBeNull();
    for (const value of ["localhost", "localhost:0", "localhost:70000", "http://localhost:3100"]) {
      expect(liveDomain({ ...LOCAL, SQUINT_LIVE_DOMAIN: value }), value).toBeNull();
    }
  });

  it("refuses localhost while the app itself is on localhost, whatever the ports", () => {
    expect(liveDomain({ SQUINT_LIVE_DOMAIN: "localhost:3100" })).toBeNull();
    expect(
      liveDomain({ AUTH_URL: "http://localhost:3000", SQUINT_LIVE_DOMAIN: "localhost:3100" }),
    ).toBeNull();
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
