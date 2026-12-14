import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCTION_SITE_URL, siteUrl, WEBSITE_DOMAIN } from "./site-url";

describe("siteUrl", () => {
  it("prefers NEXT_PUBLIC_SITE_URL over everything else", () => {
    const url = siteUrl({
      NEXT_PUBLIC_SITE_URL: "https://review.example.com",
      VERCEL_ENV: "production",
      VERCEL_URL: "squint-abc123.vercel.app",
    });
    expect(url.href).toBe("https://review.example.com/");
  });

  it("adds https to a configured host without a scheme, and ignores blank values", () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "review.example.com" }).href).toBe(
      "https://review.example.com/",
    );
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "  " }).href).toBe("http://localhost:3000/");
  });

  it("keeps an explicit http origin, such as a local tunnel", () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100" }).href).toBe(
      "http://127.0.0.1:3100/",
    );
  });

  it("uses the app's domain on production builds", () => {
    const url = siteUrl({ VERCEL_ENV: "production", VERCEL_URL: "squint-abc123.vercel.app" });
    expect(url.href).toBe(`${PRODUCTION_SITE_URL}/`);
    // The app's own domain, never the website's.
    expect(url.href).toBe("https://squintreview.app/");
  });

  it("uses the deployment host on preview and development Vercel builds", () => {
    expect(siteUrl({ VERCEL_ENV: "preview", VERCEL_URL: "squint-abc123.vercel.app" }).href).toBe(
      "https://squint-abc123.vercel.app/",
    );
    expect(siteUrl({ VERCEL_URL: "squint-dev.vercel.app" }).href).toBe(
      "https://squint-dev.vercel.app/",
    );
  });

  it("falls back to localhost outside Vercel", () => {
    expect(siteUrl({}).href).toBe("http://localhost:3000/");
  });
});

describe("vercel.json", () => {
  it("routes nothing on the website's domain, which the website's own project serves", () => {
    const config = readFileSync(join(import.meta.dirname, "../../../vercel.json"), "utf8");
    // Backslashes out, so an escaped pattern such as `squintreview\\.com` counts too.
    expect(config.replaceAll("\\", "").toLowerCase()).not.toContain(WEBSITE_DOMAIN);
  });
});
