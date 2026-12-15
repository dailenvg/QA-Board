/**
 * Headers for every response middleware handles on the app's own host. Live
 * websites (`t<ticket>.live.<app domain>`) will be served by the same
 * deployment and send their own (their `frame-ancestors` names the app's
 * origin), so these are set in middleware, after the point where a live
 * host's request leaves it. No Node imports: middleware reads it.
 */

/**
 * Every response: its own agent cluster, so a live website's script (same
 * site, so otherwise in the same process) can't reach the app's memory; and
 * framed by the app's own pages only, for browsers without `frame-ancestors`.
 */
const EVERY_RESPONSE = {
  "Origin-Agent-Cluster": "?1",
  "X-Frame-Options": "SAMEORIGIN",
} as const;

/**
 * Framed by the app's own pages only. Not set on `/api/` routes: Next keeps a
 * header middleware set over the route's own, and the image routes send
 * their own policy (`default-src 'none'; sandbox`), which must stand.
 * X-Frame-Options covers their framing.
 */
const FRAME_ANCESTORS = { "Content-Security-Policy": "frame-ancestors 'self'" } as const;

/** The headers a response for `pathname` on the app's host gets. */
export function appHostHeaders(pathname: string): Record<string, string> {
  const isApi = pathname === "/api" || pathname.startsWith("/api/");
  return isApi ? { ...EVERY_RESPONSE } : { ...EVERY_RESPONSE, ...FRAME_ANCESTORS };
}
