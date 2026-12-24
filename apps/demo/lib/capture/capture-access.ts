import type { BrowserContext, Route } from "playwright-core";
import { describeError } from "../auth/http";
import type { SiteAccess } from "../live/site-access-schema";
import { siteAccessHeaders } from "../live-proxy/site-access-headers";
import type { StepLog } from "./step-log";

/**
 * Site access in a capture this server runs itself (D38): only for the
 * project's own origin. A username and password go to the browser as
 * `httpCredentials` scoped to that origin, which Chromium answers a login
 * challenge with there alone. Headers (Vercel's bypass, a custom one) are
 * added to that origin's requests only, by fetching each through the
 * context (and so through the capture's guard proxy) with no redirect
 * followed: a redirect comes back to the browser, which asks for its target
 * as a new request, and a target on another origin goes out without them.
 * (`route.continue` with headers would carry them across redirects.) A
 * capture sent to `SQUINT_CAPTURE_URL` never gets any of it (`capture.ts`).
 */

export interface CaptureAccess {
  /** The project's origin, as `URL.origin` writes it: the only one that gets site access. */
  origin: string;
  access: SiteAccess;
}

/** How long one request fetched with site access may take, as any page step may. */
const FETCH_TIMEOUT_MS = 25_000;

/** The browser context's login for the project's origin, if a username and password are saved. */
export function captureCredentials(
  given: CaptureAccess | null,
): { username: string; password: string; origin: string } | undefined {
  const basic = given?.access.basic;
  return basic && given ? { ...basic, origin: given.origin } : undefined;
}

/** The headers the project's origin gets: site access but the login, which the browser answers itself. */
export function captureHeaders(given: CaptureAccess | null): Record<string, string> {
  if (!given) return {};
  const { vercel, header } = given.access;
  return siteAccessHeaders({ ...(vercel ? { vercel } : {}), ...(header ? { header } : {}) });
}

/** Whether a request to `url` gets site access: the project's own origin only. */
export function getsAccess(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** One request: fetched with the headers if it's for the project's origin, else left to the browser. */
async function routed(
  route: Route,
  origin: string,
  headers: Record<string, string>,
  log: StepLog,
): Promise<void> {
  const request = route.request();
  if (!getsAccess(request.url(), origin)) {
    await route.fallback();
    return;
  }
  try {
    // Through the context's proxy, the capture's guard proxy, which looks every host up itself
    // (`guardedLookup`): in playwright-core 1.64.1, pinned exactly in package.json, `Route.fetch`
    // is `context.request._innerFetch`, whose agent comes from the context's (or browser's)
    // `proxy` option: an HttpsProxyAgent that CONNECTs through it. `e2e/site-access.spec.ts`
    // checks a fetch here asks that proxy for its tunnel; recheck both on an upgrade.
    const response = await route.fetch({
      headers: { ...request.headers(), ...headers },
      maxRedirects: 0,
      timeout: FETCH_TIMEOUT_MS,
    });
    await route.fulfill({ response });
  } catch (error) {
    // The error's kind only: Playwright's messages can list the request's headers.
    log(`site access fetch failed (${describeError(error)})`);
    await route.abort("failed").catch(() => undefined);
  }
}

/**
 * Adds site access's headers to the project's origin's requests in
 * `context`, before any page opens. Nothing when there are none to add.
 */
export async function routeSiteAccess(
  context: Pick<BrowserContext, "route">,
  given: CaptureAccess | null,
  log: StepLog,
): Promise<void> {
  const headers = captureHeaders(given);
  if (!given || Object.keys(headers).length === 0) return;
  const { origin } = given;
  await context.route("**/*", (route) => routed(route, origin, headers, log));
  log("site access");
}
