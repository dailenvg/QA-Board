import { expect, type Page, type Request } from "@playwright/test";

/**
 * The app's writes (any `/api/` request but a GET or HEAD) a page has in flight.
 *
 * Why: with Node middleware, Next 15.5 swaps a write's request stream for a
 * copy of its body (`getCloneableBody` in next/dist/server/body-streams.js).
 * A browser that drops the request before the answer (a reload, or a test's
 * page closing) then leaves that stream with an `error` nobody listens to,
 * and `next start` logs `⨯ uncaughtException: [Error: aborted]`. The route has
 * already answered or caught it, so nothing is lost, but the log looks like a
 * crash. Tests wait for writes to finish before a reload, and before the page
 * closes, so the log only ever means something.
 */
const inFlight = new WeakMap<Page, Set<Request>>();

function isWrite(request: Request): boolean {
  const method = request.method();
  return (
    method !== "GET" && method !== "HEAD" && new URL(request.url()).pathname.startsWith("/api/")
  );
}

/** Starts counting `page`'s writes; call once, before the page does anything. */
export function trackWrites(page: Page): void {
  const pending = new Set<Request>();
  inFlight.set(page, pending);
  page.on("request", (request) => {
    if (isWrite(request)) pending.add(request);
  });
  const done = (request: Request) => pending.delete(request);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
}

/** Waits until `page` has no write in flight, up to `timeout` ms. */
export async function settleWrites(page: Page, timeout = 5_000): Promise<void> {
  const pending = inFlight.get(page);
  if (!pending) return;
  await expect.poll(() => pending.size, { timeout }).toBe(0);
}
