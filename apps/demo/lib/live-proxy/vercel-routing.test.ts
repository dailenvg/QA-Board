import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { liveDomain } from "../live/live-config";
import { appHostOnly } from "./host-routing";

/**
 * vercel.json applies to every domain on the project, and its rules run
 * before Next's host rewrites (B15). Its mascot rules must stay off the live
 * domain, so a ticket host's `/mascot` is the site's, framed by the app, and
 * not Squint's mascot with the app's framing headers.
 */

const VERCEL_JSON = fileURLToPath(new URL("../../../../vercel.json", import.meta.url));

interface Rule {
  source: string;
  missing?: unknown;
  has?: unknown;
}

const config = JSON.parse(readFileSync(VERCEL_JSON, "utf8")) as {
  headers: Rule[];
  rewrites: Rule[];
};

/** Production's live domain, as the runbook sets it. */
const PRODUCTION_LIVE = liveDomain({
  VERCEL_ENV: "production",
  AUTH_URL: "https://squintreview.app",
  SQUINT_LIVE_DOMAIN: "live.squintreview.app",
});

describe("vercel.json", () => {
  const mascotRules = [...config.headers, ...config.rewrites].filter((rule) =>
    rule.source.startsWith("/mascot"),
  );

  it("has the mascot's rules", () => {
    expect(mascotRules).toHaveLength(4);
  });

  it("keeps every mascot rule off production's live domain, as next.config does its own", () => {
    expect(PRODUCTION_LIVE).not.toBeNull();
    for (const rule of mascotRules) {
      expect(rule.missing, rule.source).toEqual(appHostOnly(PRODUCTION_LIVE).missing);
    }
  });

  it("sends everything else to the app, on every host, live ones included", () => {
    const catchAll = config.rewrites.at(-1);
    expect(catchAll).toEqual({ source: "/(.*)", destination: { service: "demo" } });
  });
});
