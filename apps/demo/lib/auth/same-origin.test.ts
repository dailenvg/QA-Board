import { describe, expect, it } from "vitest";
import { appOrigins, isAppOrigin, isForeignWrite } from "./same-origin";

const PROD = { AUTH_URL: "https://squintreview.app", VERCEL_ENV: "production" };
const TICKET = "https://tabc.live.squintreview.app";

function write(
  headers: Record<string, string>,
  { method = "POST", url = "https://squintreview.app/api/x" } = {},
): Request {
  return new Request(url, { method, headers });
}

describe("appOrigins", () => {
  it("is the auth origin and the site URL in production, nothing else", () => {
    expect([
      ...appOrigins({ ...PROD, VERCEL_URL: "squint-abc.vercel.app", VERCEL_BRANCH_URL: "b.app" }),
    ]).toEqual(["https://squintreview.app"]);
  });

  it("adds a preview's deployment and branch hosts", () => {
    const origins = appOrigins({
      VERCEL_ENV: "preview",
      VERCEL_URL: "squint-abc.vercel.app",
      VERCEL_BRANCH_URL: "squint-git-x.vercel.app",
    });
    expect([...origins].sort()).toEqual([
      "https://squint-abc.vercel.app",
      "https://squint-git-x.vercel.app",
    ]);
  });

  it("allows nothing for a malformed URL", () => {
    expect([...appOrigins({ AUTH_URL: "not a url", NEXT_PUBLIC_SITE_URL: "http://[" })]).toEqual(
      [],
    );
  });
});

describe("isAppOrigin", () => {
  const url = new URL("https://squintreview.app/api/x");

  it("takes exactly the app's origin", () => {
    expect(isAppOrigin("https://squintreview.app", url, PROD)).toBe(true);
    for (const origin of [
      null,
      "",
      "null",
      TICKET,
      "https://live.squintreview.app",
      "https://www.squintreview.app",
      "https://squintreview.com",
      "http://squintreview.app",
      "https://squintreview.app:443",
      "https://squintreview.app/",
      "https://SQUINTREVIEW.app",
      "https://squintreview.app.evil.example",
    ]) {
      expect(isAppOrigin(origin, url, PROD)).toBe(false);
    }
  });

  it("takes any loopback name for this machine's server, on its own port only", () => {
    const local = new URL("http://localhost:3100/api/x");
    expect(isAppOrigin("http://127.0.0.1:3100", local, {})).toBe(true);
    expect(isAppOrigin("http://localhost:3100", local, {})).toBe(true);
    expect(isAppOrigin("http://127.0.0.1:3101", local, {})).toBe(false);
    expect(isAppOrigin("http://t1.live.localhost:3100", local, {})).toBe(false);
    expect(isAppOrigin("http://localhost:3100", url, PROD)).toBe(false);
  });
});

describe("isForeignWrite", () => {
  const own = { origin: "https://squintreview.app", "sec-fetch-site": "same-origin" };

  it("passes the app's own writes, with or without Sec-Fetch-Site", () => {
    expect(isForeignWrite(write(own), PROD)).toBe(false);
    expect(isForeignWrite(write({ origin: own.origin }), PROD)).toBe(false);
    expect(isForeignWrite(write({ ...own, "sec-fetch-site": "none" }), PROD)).toBe(false);
  });

  it("refuses a write from a live website, by either header", () => {
    expect(isForeignWrite(write({ ...own, "sec-fetch-site": "same-site" }), PROD)).toBe(true);
    expect(isForeignWrite(write({ origin: TICKET }), PROD)).toBe(true);
    expect(isForeignWrite(write({ origin: TICKET, "sec-fetch-site": "same-site" }), PROD)).toBe(
      true,
    );
  });

  it("refuses cross-site, unknown Sec-Fetch-Site values and a missing Origin", () => {
    expect(isForeignWrite(write({ ...own, "sec-fetch-site": "cross-site" }), PROD)).toBe(true);
    expect(isForeignWrite(write({ ...own, "sec-fetch-site": "same-planet" }), PROD)).toBe(true);
    expect(isForeignWrite(write({}), PROD)).toBe(true);
    expect(isForeignWrite(write({ "sec-fetch-site": "same-origin" }), PROD)).toBe(true);
  });

  it("checks every method that can change something, and none that can't", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(isForeignWrite(write({ origin: TICKET }, { method }), PROD)).toBe(true);
    }
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(isForeignWrite(write({ origin: TICKET }, { method }), PROD)).toBe(false);
    }
  });
});
