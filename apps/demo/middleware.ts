import { NextResponse, type NextRequest } from "next/server";
import { appHostHeaders } from "@/lib/app-host-headers";
import { loginHref, PATH_HEADER } from "@/lib/auth/next-path";
import { isPublicPath, opensSignedOut } from "@/lib/auth/public-paths";
import { isExemptWrite, refuseForeignWrite } from "@/lib/auth/same-origin";
import {
  expirePlainSessionCookie,
  sessionTokenOf,
  setSessionCookie,
} from "@/lib/auth/session-cookie";
import { liveDomain, type LiveDomain } from "@/lib/live/live-config";
import { isLiveHost, isProxyPath, ticketLabelOf } from "@/lib/live-proxy/host-routing";

/**
 * Every request but Next's static files. A live website's host returns
 * first, before anything below (`liveHostResponse`); everything after that
 * is the app's own host: its trailing-slash redirect, then `appHostResponse`,
 * with the app host's headers and the old session cookie cleared
 * (`withAppHost`).
 */
export function middleware(request: NextRequest) {
  return (
    liveHostResponse(request) ??
    withAppHost(request, trailingSlashRedirect(request) ?? appHostResponse(request))
  );
}

/** A bare 404, for hosts and paths that are nothing here. */
function notFound(): NextResponse {
  return new NextResponse("Not found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/**
 * The live domain's answer, before any session or cookie is looked at and
 * before the write check (a live website legitimately takes writes from
 * other sites, such as a payment frame posting back): a ticket host
 * (`t<label>.<live domain>`, exactly) goes on, untouched, to the proxy
 * route next.config rewrites it to; any other name on the live domain (its
 * apex, `www.`, a bad label, upper case, extra labels) is a 404 (B4), and so
 * is every live host while the build's live domain and the runtime's differ
 * (`liveRouting`). On the app's own host, the proxy's paths are a 404 too.
 * Null: the app's host, for everything below.
 */
function liveHostResponse(request: NextRequest): NextResponse | null {
  const { domain, refused } = liveRouting();
  const host = request.headers.get("host") ?? "";
  if (refused.some((name) => isLiveHost(host, name))) return notFound();
  if (domain && isLiveHost(host, domain)) {
    return ticketLabelOf(host, domain) ? NextResponse.next() : notFound();
  }
  return isProxyPath(request.nextUrl.pathname) ? withAppHost(request, notFound()) : null;
}

interface LiveRouting {
  /** The live domain, when the build's host rewrites were made for this same one. */
  domain: LiveDomain | null;
  /** Live domains whose every host answers 404: the build's and the runtime's, when they differ. */
  refused: LiveDomain[];
}

let warnedMismatch = false;

/**
 * The live domain to route by. next.config's host rewrites are fixed at build
 * time (`SQUINT_LIVE_DOMAIN_BUILD`, its host or ""), and this reads the
 * runtime's: when the two differ, a ticket host could reach the app's own
 * pages unrewritten, so live websites are off on both until a rebuild, and
 * every host of either answers 404. Logged once per instance, no host named.
 */
function liveRouting(): LiveRouting {
  const runtime = liveDomain();
  const built = process.env.SQUINT_LIVE_DOMAIN_BUILD ?? "";
  if ((runtime?.host ?? "") === built) return { domain: runtime, refused: [] };
  if (!warnedMismatch) {
    warnedMismatch = true;
    console.error("squint live: the live domain differs from the build's; live websites are off");
  }
  const refused: LiveDomain[] = runtime ? [runtime] : [];
  if (built) refused.push({ protocol: "https:", host: built });
  return { domain: null, refused };
}

/**
 * The app's paths without a trailing slash, as Next itself would redirect
 * them (308, query kept) were it not off for every host (next.config's
 * `skipTrailingSlashRedirect`, so a live website's paths reach its site as
 * they are). The redirect stays on the app's host: `//x.example/` goes to
 * `//x.example` there, never to x.example.
 */
function trailingSlashRedirect(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (pathname === "/" || !pathname.endsWith("/")) return null;
  // A plain URL: NextURL would write the trailing slash back.
  const url = new URL(request.url);
  url.pathname = pathname.replace(/\/+$/, "") || "/";
  return NextResponse.redirect(url, 308);
}

/**
 * In order: a write the app's own pages didn't send is refused (403, before
 * anything else looks at the request; `refuseForeignWrite`, bar the exempt
 * routes). Then browsers without a session cookie go to /login (API routes
 * get a 401), except to public paths and pages that answer them themselves
 * (a project's link). Checks only that the cookie is there: the session
 * itself is checked in server code (`lib/auth/guards.ts`). Passes the
 * asked-for path on as `PATH_HEADER`, so a server-side redirect to /login can
 * return there, and re-sets the cookie so its 30 days run from the last visit.
 */
function appHostResponse(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const refused = isExemptWrite(pathname, request.headers) ? null : refuseForeignWrite(request);
  if (refused) return new NextResponse(refused.body, refused);
  if (isPublicPath(pathname)) return NextResponse.next();

  const token = sessionTokenOf(request.headers.get("cookie"));
  if (!token) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    if (opensSignedOut(pathname)) return NextResponse.next();
    return NextResponse.redirect(new URL(loginHref(`${pathname}${search}`), request.url));
  }

  const forwarded = new Headers(request.headers);
  forwarded.set(PATH_HEADER, `${pathname}${search}`);
  const response = NextResponse.next({ request: { headers: forwarded } });
  setSessionCookie(response, token, request.nextUrl);
  return response;
}

/** The app host's headers (`appHostHeaders`), and the cookie from before `__Host-` cleared. */
function withAppHost(request: NextRequest, response: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(appHostHeaders(request.nextUrl.pathname))) {
    response.headers.set(name, value);
  }
  expirePlainSessionCookie(response, request.headers.get("cookie"), request.nextUrl);
  return response;
}

export const config = {
  // Vercel services (vercel.json) can't deploy Edge functions, so middleware runs on Node.
  runtime: "nodejs",
  // Every path but Next's static files and image optimizer, so every route handler, page and
  // server action (a POST to a page's path) passes the write check.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
