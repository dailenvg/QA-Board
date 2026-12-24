import { describe, expect, it } from "vitest";
import { siteAccessFlags } from "./live-flag";

const KEY = Buffer.alloc(32, 1).toString("base64");

describe("siteAccessFlags", () => {
  it("offers site access with live websites on and a usable key (D37)", () => {
    expect(siteAccessFlags(true, { PROJECT_AUTH_KEY: KEY })).toEqual({
      siteAccess: true,
      captureUsesSiteAccess: true,
      siteAccessLocalOrigin: null,
    });
  });

  it("offers nothing with live websites off, or without a usable key", () => {
    const none = { siteAccess: false, captureUsesSiteAccess: false, siteAccessLocalOrigin: null };
    expect(siteAccessFlags(false, { PROJECT_AUTH_KEY: KEY })).toEqual(none);
    expect(siteAccessFlags(true, {})).toEqual(none);
    expect(siteAccessFlags(true, { PROJECT_AUTH_KEY: "short", AUTH_SECRET: KEY })).toEqual(none);
  });

  it("says a capture sent to the capture service doesn't use it (D38)", () => {
    const flags = siteAccessFlags(true, {
      PROJECT_AUTH_KEY: KEY,
      SQUINT_CAPTURE_URL: "https://capture.test",
    });
    expect(flags).toMatchObject({ siteAccess: true, captureUsesSiteAccess: false });
  });

  it("names the e2e stub's origin in Playwright only", () => {
    const env = {
      PROJECT_AUTH_KEY: KEY,
      SQUINT_LIVE_DOMAIN: "live.localhost:3100",
      SQUINT_LIVE_ALLOW_LOCAL: "http://127.0.0.1:4555",
    };
    expect(siteAccessFlags(true, env).siteAccessLocalOrigin).toBe("http://127.0.0.1:4555");
    expect(siteAccessFlags(true, { ...env, VERCEL: "1" }).siteAccessLocalOrigin).toBeNull();
  });
});
