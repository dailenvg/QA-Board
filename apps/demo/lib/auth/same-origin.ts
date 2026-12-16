import { siteUrl } from "../site-url";
import { authOrigin, type AuthEnv } from "./auth-url";
import { isLocalHttp } from "./session-cookie";

/**
 * Writes only from the app's own pages. Live websites are served on
 * subdomains of the app's domain (`t<ticket>.live.<app domain>`): another
 * origin, but the same site, so the browser sends the SameSite=Lax session
 * cookie along with their requests. A write therefore needs the app's own
 * origin, said by the browser itself. Middleware checks every write this way
 * (bar `isExemptWrite`), and the routes a guest or an owner key can write
 * through check it again (`refuseForeignWrite`). No Node imports: middleware
 * reads it too.
 */

const NO_STORE = { "cache-control": "no-store" };

/** Methods that change nothing here, so need no origin. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * `Sec-Fetch-Site` values a write may carry: from the app's own pages, or
 * started by the user. `same-site` (a live website) and `cross-site` are
 * refused, and so is anything a later browser adds.
 */
const OWN_FETCH_SITES = new Set(["same-origin", "none"]);

/**
 * The origins the app serves its pages from: its auth origin, its site URL
 * and, on a Vercel preview, the deployment's own and its branch's hosts.
 * Never a live website's: `liveDomain` refuses the app's own hosts, and any
 * under vercel.app.
 */
export function appOrigins(env: AuthEnv = process.env): Set<string> {
  const candidates = [() => authOrigin(env), () => siteUrl(env)];
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "production") {
    for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL]) {
      const trimmed = host?.trim();
      if (trimmed) candidates.push(() => new URL(`https://${trimmed}`));
    }
  }
  const origins = new Set<string>();
  for (const origin of candidates) {
    try {
      origins.add(origin().origin);
    } catch {
      // A malformed URL in the environment: no origin of the app's, so it allows nothing.
    }
  }
  return origins;
}

/**
 * Plain http on this machine, on the request's own port: the dev or e2e
 * server, whichever of localhost, 127.0.0.1 or [::1] the browser used (Next
 * reports them all as localhost).
 */
function isSameLocalServer(origin: string, requestUrl: URL): boolean {
  try {
    const url = new URL(origin);
    return (
      url.origin === origin &&
      isLocalHttp(url) &&
      isLocalHttp(requestUrl) &&
      url.port === requestUrl.port
    );
  } catch {
    return false;
  }
}

/** Whether an `Origin` header is exactly one of the app's own origins. */
export function isAppOrigin(
  origin: string | null,
  requestUrl: URL,
  env: AuthEnv = process.env,
): boolean {
  if (!origin) return false;
  return appOrigins(env).has(origin) || isSameLocalServer(origin, requestUrl);
}

/**
 * A write (any method but GET, HEAD and OPTIONS) the app's own pages didn't
 * send: `Sec-Fetch-Site` says `same-site` or `cross-site`, or `Origin` is
 * missing or isn't exactly one of the app's origins (`isAppOrigin`).
 * Browsers send `Origin` on every write, so only non-browser callers lack it,
 * and the few routes they may call are exempt in middleware (`isExemptWrite`).
 */
export function isForeignWrite(request: Request, env: AuthEnv = process.env): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && !OWN_FETCH_SITES.has(site)) return true;
  return !isAppOrigin(request.headers.get("origin"), new URL(request.url), env);
}

/** 403 `{ error: "cross-site" }`: a write from another site, refused before any work. */
export function crossSiteRefusal(): Response {
  return Response.json({ error: "cross-site" }, { status: 403, headers: NO_STORE });
}

/** A 403 `cross-site` for a foreign write (`isForeignWrite`), else null. */
export function refuseForeignWrite(request: Request): Response | null {
  return isForeignWrite(request) ? crossSiteRefusal() : null;
}

/** A route middleware lets foreign writes through to, and why. */
interface WriteExemption {
  /** The route's path, as its folder under app/ names it. */
  route: string;
  matches: (pathname: string, headers: Headers) => boolean;
}

/**
 * The routes that take writes from outside a browser on the app's pages. None
 * of them reads the session cookie, so riding it gets a caller nothing. The
 * middleware test lists them too: a new entry has to be added there on purpose.
 */
export const WRITE_EXEMPTIONS: readonly WriteExemption[] = [
  {
    // The review widget's API: every request carries the review token in `x-pinpoint-token`,
    // checked timing-safe by @pinpoint/server, which never reads a cookie. API clients and the
    // e2e suite call it without an Origin.
    route: "/api/pinpoint",
    matches: (pathname) => pathname === "/api/pinpoint",
  },
  {
    // One-click unsubscribe (RFC 8058): mail providers POST it from their own servers, with no
    // Origin, and the signed token in `?t=` is the proof. The page's JSON post is checked for
    // a cross-site Origin by the route itself. No session is read.
    route: "/api/notify/unsubscribe",
    matches: (pathname) => pathname === "/api/notify/unsubscribe",
  },
  {
    // Vercel Blob's upload-completed callback, posted by Vercel's servers with no Origin. Only
    // with `x-vercel-signature`, the header the route branches on: that branch verifies the
    // signature against the store's token and never reads the session. A member's token
    // request, the same route without the header, gets no exemption. Browsers can't add the
    // header from another origin without a CORS preflight, which the app never allows.
    route: "/api/w/[workspaceId]/blobs/token",
    matches: (pathname, headers) =>
      /^\/api\/w\/[^/]+\/blobs\/token$/.test(pathname) && headers.has("x-vercel-signature"),
  },
];

/** Whether middleware lets a foreign write to `pathname` through (`WRITE_EXEMPTIONS`). */
export function isExemptWrite(pathname: string, headers: Headers): boolean {
  return WRITE_EXEMPTIONS.some((exemption) => exemption.matches(pathname, headers));
}
