import { beforeEach, describe, expect, it, vi } from "vitest";
import { DOT_SEGMENT_SOURCE } from "./host-routing";

/**
 * next.config's live routing, as a build reads it: the host rewrites, and the live domain they
 * were built for, which middleware compares with the runtime's (`SQUINT_LIVE_DOMAIN_BUILD`).
 */

async function builtConfig(env: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return (await import("@/next.config")).default;
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "https://squintreview.app");
  vi.stubEnv("VERCEL_ENV", "production");
});

describe("next.config", () => {
  it("records the live domain its rewrites were built for", async () => {
    const config = await builtConfig({ SQUINT_LIVE_DOMAIN: "live.squintreview.app" });
    expect(config.env?.SQUINT_LIVE_DOMAIN_BUILD).toBe("live.squintreview.app");
    const rewrites = await config.rewrites?.();
    const beforeFiles = (rewrites && !Array.isArray(rewrites) && rewrites.beforeFiles) || [];
    expect(beforeFiles.map((rule) => rule.source)).toEqual([
      "/:path*",
      DOT_SEGMENT_SOURCE,
      "/:path*",
    ]);
  });

  it("records none, and rewrites nothing, without a live domain", async () => {
    const config = await builtConfig({ SQUINT_LIVE_DOMAIN: "" });
    expect(config.env?.SQUINT_LIVE_DOMAIN_BUILD).toBe("");
    const rewrites = await config.rewrites?.();
    expect(rewrites && !Array.isArray(rewrites) ? rewrites.beforeFiles : null).toEqual([]);
  });

  it("turns Next's own trailing-slash redirect off, for every host", async () => {
    const config = await builtConfig({});
    expect(config.skipTrailingSlashRedirect).toBe(true);
  });
});
