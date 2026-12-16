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

/**
 * Every request but Next's static files. A live website's host will return
 * first, before anything below (PR 2b); everything after that is the app's
 * own host: `appHostResponse`, with the app host's headers and the old
 * session cookie cleared (`withAppHost`).
 */
export function middleware(request: NextRequest) {
  return withAppHost(request, appHostResponse(request));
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
