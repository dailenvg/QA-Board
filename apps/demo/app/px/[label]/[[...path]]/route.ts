import { serveLive } from "@/lib/live-proxy/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Upstream answers are capped at 55 seconds in all (`UPSTREAM_LIMITS.totalMs`). */
export const maxDuration = 60;

type Context = { params: Promise<{ label: string; path?: string[] }> };

/**
 * Every request on a live website's ticket host, in any method, arrives here
 * through next.config's host rewrite (`liveHostRewrites`) and goes to the
 * live proxy (`serveLive`). The path segments go unused: the upstream path is the
 * browser's raw one, from the request's URL. On the app's own host,
 * middleware answers `/px` with a 404 before this runs.
 */
async function handle(request: Request, { params }: Context): Promise<Response> {
  return serveLive(request, (await params).label);
}

export {
  handle as DELETE,
  handle as GET,
  handle as HEAD,
  handle as OPTIONS,
  handle as PATCH,
  handle as POST,
  handle as PUT,
};
