import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCTION_SITE_URL, siteUrl } from "./site-url";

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
    // The host Vercel serves, not the old domain that redirects to it.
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

type Redirect = {
  source: string;
  has: Array<{ type: string; value: string }>;
  destination: string;
  permanent: boolean;
};

/** Paths that emails and link cards already sent point at on the old hosts, which keep serving them. */
const SERVED_ON_OLD_HOSTS = [
  "/api/notify/unsubscribe",
  "/api/notify/crops/p4yl0ad.s1g",
  "/api/c/k3y/brand/icon",
  "/api/s/t0k3n/brand/icon",
  "/api/p/123/brand/icon",
  "/opengraph-image",
  "/twitter-image",
  "/s/opengraph-image",
  "/s/twitter-image",
  "/s/t0k3n/opengraph-image",
  "/s/t0k3n/twitter-image",
  "/p/123/opengraph-image",
  "/p/123/twitter-image",
];

const REDIRECTED = [
  "/",
  "/s/t0k3n",
  "/s/t0k3n/",
  "/p/123",
  "/join/t0k3n",
  "/reset/t0k3n",
  "/email-change/t0k3n",
  "/login",
  "/mascot",
  "/mascot/assets/app.js",
  "/api/auth/login",
  "/api/notify/unsubscribe/x",
  "/api/notify/unsubscribe2",
  "/api/notify/crops",
  "/api/notify/crops/a/b",
  "/api/s/t0k3n/brand/logo",
  "/api/s/t0k3n/brand/icon/x",
  "/api/x/k3y/brand/icon",
  "/p/123/opengraph-image-evil",
  "/p/123/opengraph-image/",
  "/p/1/2/opengraph-image",
  "/s/1/2/twitter-image",
  "/x/opengraph-image",
];

describe("the old domain's redirect (vercel.json)", () => {
  const { redirects } = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../../vercel.json"), "utf8"),
  ) as { redirects: Redirect[] };
  const [redirect] = redirects;

  it("sends squintreview.com to the app's domain for good, path and all", () => {
    expect(redirects).toEqual([
      {
        source:
          "/:path((?!(?:(?:s/|s/[^/]+/|p/[^/]+/)?(?:opengraph|twitter)-image|api/[cps]/[^/]+/brand/icon|api/notify/crops/[^/]+|api/notify/unsubscribe)$).*)",
        has: [{ type: "host", value: "^(www\\.)?squintreview\\.com$" }],
        destination: `${PRODUCTION_SITE_URL}/:path`,
        permanent: true,
      },
    ]);
  });

  it("matches the old hosts only, never the app's own or the live site's", () => {
    const host = new RegExp(redirect?.has[0]?.value ?? "");
    expect(host.test("squintreview.com")).toBe(true);
    expect(host.test("www.squintreview.com")).toBe(true);
    for (const other of [
      "squintreview.app",
      "www.squintreview.app",
      "live.squintreview.com",
      "t42.live.squintreview.com",
      "www.squintreview.com.evil.test",
    ]) {
      expect(host.test(other)).toBe(false);
    }
  });

  it("keeps serving the unsubscribe and image paths already sent, and redirects the rest", () => {
    // As Vercel compiles `/:path(<pattern>)`: matched against the path alone, never the query.
    const pattern = /^\/:path\((.*)\)$/.exec(redirect?.source ?? "")?.[1] ?? "";
    const path = new RegExp(`^(?:/(${pattern}))$`);
    for (const served of SERVED_ON_OLD_HOSTS) expect(path.test(served), served).toBe(false);
    for (const moved of REDIRECTED) expect(path.test(moved), moved).toBe(true);
  });
});
