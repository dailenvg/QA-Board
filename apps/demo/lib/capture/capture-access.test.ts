import type { Route } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import {
  captureCredentials,
  captureHeaders,
  getsAccess,
  routeSiteAccess,
  type CaptureAccess,
} from "./capture-access";

const SECRET = "s".repeat(32);
const GIVEN: CaptureAccess = {
  origin: "https://preview.example.com",
  access: {
    vercel: { secret: SECRET },
    basic: { username: "ana", password: "pw" },
    header: { name: "X-Preview", value: "tok" },
  },
};

/** A route for `url` that records what the capture did with it. */
function fakeRoute(url: string, fetched: Promise<unknown> = Promise.resolve({ status: 200 })) {
  const calls = {
    fallback: vi.fn(() => Promise.resolve()),
    fetch: vi.fn((_options: unknown) => fetched),
    fulfill: vi.fn((_options: unknown) => Promise.resolve()),
    abort: vi.fn((_code: string) => Promise.resolve()),
  };
  const route = {
    request: () => ({ url: () => url, headers: () => ({ accept: "text/html" }) }),
    ...calls,
  } as unknown as Route;
  return { route, calls };
}

/** The handler `routeSiteAccess` installs, and what it logged. */
async function installed(given: CaptureAccess | null) {
  const log = vi.fn();
  let handler: ((route: Route) => Promise<void>) | null = null;
  const context = {
    route: vi.fn((_pattern: string, next: (route: Route) => Promise<void>) => {
      handler = next;
      return Promise.resolve();
    }),
  };
  await routeSiteAccess(context as never, given, log);
  return { handler: handler as ((route: Route) => Promise<void>) | null, log, context };
}

describe("capture site access", () => {
  it("scopes the login to the project's origin and leaves it out of the headers", () => {
    expect(captureCredentials(GIVEN)).toEqual({
      username: "ana",
      password: "pw",
      origin: "https://preview.example.com",
    });
    expect(captureHeaders(GIVEN)).toEqual({
      "x-vercel-protection-bypass": SECRET,
      "x-preview": "tok",
    });
    expect(captureCredentials(null)).toBeUndefined();
    expect(captureHeaders(null)).toEqual({});
  });

  it("matches the project's origin exactly", () => {
    const origin = GIVEN.origin;
    expect(getsAccess("https://preview.example.com/a.css", origin)).toBe(true);
    expect(getsAccess("http://preview.example.com/", origin)).toBe(false);
    expect(getsAccess("https://cdn.example.com/a.js", origin)).toBe(false);
    expect(getsAccess("https://preview.example.com.evil.test/", origin)).toBe(false);
    expect(getsAccess("not a url", origin)).toBe(false);
  });

  it("installs no route without headers to add (a login only, or nothing)", async () => {
    const loginOnly = { ...GIVEN, access: { basic: GIVEN.access.basic } };
    for (const given of [null, loginOnly]) {
      const { context } = await installed(given);
      expect(context.route).not.toHaveBeenCalled();
    }
  });

  it("fetches the project's origin's requests with the headers, following no redirect", async () => {
    const { handler } = await installed(GIVEN);
    const { route, calls } = fakeRoute("https://preview.example.com/page");
    await handler?.(route);
    expect(calls.fetch).toHaveBeenCalledWith({
      headers: { accept: "text/html", "x-vercel-protection-bypass": SECRET, "x-preview": "tok" },
      maxRedirects: 0,
      timeout: 25_000,
    });
    expect(calls.fulfill).toHaveBeenCalledWith({ response: { status: 200 } });
    expect(calls.fallback).not.toHaveBeenCalled();
  });

  it("leaves every other origin's request to the browser, without the headers", async () => {
    const { handler } = await installed(GIVEN);
    const { route, calls } = fakeRoute("https://elsewhere.test/login");
    await handler?.(route);
    expect(calls.fallback).toHaveBeenCalledOnce();
    expect(calls.fetch).not.toHaveBeenCalled();
  });

  it("aborts a request whose fetch fails, logging the error's kind only", async () => {
    const { handler, log } = await installed(GIVEN);
    const failed = Promise.reject(new Error(`net::ERR x-preview: tok ${SECRET}`));
    failed.catch(() => undefined);
    const { route, calls } = fakeRoute("https://preview.example.com/", failed);
    await handler?.(route);
    expect(calls.abort).toHaveBeenCalledWith("failed");
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("site access fetch failed");
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain("tok");
  });
});
