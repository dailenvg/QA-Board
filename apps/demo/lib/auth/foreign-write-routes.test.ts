import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as captureRoute from "@/app/api/capture/route";
import * as clientCommentsRoute from "@/app/api/s/[token]/comments/route";
import * as shareRoute from "@/app/api/shares/[shareId]/route";

/**
 * The route handlers' own write check (`refuseForeignWrite`), without the
 * middleware in front: an owner-key route (`asOwner`), a guest route
 * (`asClient`) and the signed-in capture. None of these also runs the older
 * Host-based `isCrossSite`, so only that check can refuse these requests.
 */

vi.mock("@/lib/auth/guards", () => ({
  apiSession: () =>
    Promise.resolve({
      ok: false,
      response: Response.json({ error: "unauthenticated" }, { status: 401 }),
    }),
  apiAccount: () =>
    Promise.resolve({
      ok: false,
      response: Response.json({ error: "unauthenticated" }, { status: 401 }),
    }),
}));

const APP = "https://squintreview.app";
const TICKET = "https://tabc.live.squintreview.app";

let address = 0;

function write(method: string, path: string, headers: Record<string, string>): Request {
  address += 1;
  return new Request(`${APP}${path}`, {
    method,
    headers: {
      host: "squintreview.app",
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${address % 250}`,
      ...headers,
    },
    body: "{}",
  });
}

/** Each route, called straight, with the headers given. */
const ROUTES = {
  "asOwner (PATCH /api/shares/[shareId])": (headers: Record<string, string>) =>
    shareRoute.PATCH(write("PATCH", "/api/shares/share-x", headers), {
      params: Promise.resolve({ shareId: "share-x" }),
    }),
  "asClient (POST /api/s/[token]/comments)": (headers: Record<string, string>) =>
    clientCommentsRoute.POST(write("POST", `/api/s/${"t".repeat(43)}/comments`, headers), {
      params: Promise.resolve({ token: "t".repeat(43) }),
    }),
  "POST /api/capture": (headers: Record<string, string>) =>
    captureRoute.POST(write("POST", "/api/capture", headers)),
};

beforeEach(() => {
  vi.stubEnv("AUTH_URL", APP);
  vi.stubEnv("VERCEL_ENV", "production");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(Object.entries(ROUTES))("%s on its own", (_name, call) => {
  it("refuses a live website's Origin", async () => {
    const response = await call({ origin: TICKET });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "cross-site" });
  });

  it("refuses Sec-Fetch-Site: same-site, even with the app's Origin", async () => {
    const response = await call({ origin: APP, "sec-fetch-site": "same-site" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "cross-site" });
  });

  it("goes on to its own checks for the app's own write", async () => {
    const response = await call({ origin: APP, "sec-fetch-site": "same-origin" });
    expect(response.status).not.toBe(403);
  });
});
