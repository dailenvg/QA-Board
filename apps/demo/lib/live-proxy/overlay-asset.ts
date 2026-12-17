import { OVERLAY_HASH, OVERLAY_SOURCE } from "./overlay-bundle.generated";
import { pageConfigMarkup, SQUINT_PATH_PREFIX, type PageConfig } from "./page-config";
import { liveSecurityHeaders } from "./response-headers";

/**
 * The live overlay (`packages/live-overlay`) on the ticket host, at exactly
 * `/__squint/overlay-<hash>.js` (D30). The hash is the bundle's own, so the
 * script is cached for good and a new build gets a new URL. Its bytes are
 * compiled into the server (overlay-bundle.generated.ts, written by
 * scripts/generate-live-overlay.mjs from the package's build), never read
 * from disk at run time. Every other `/__squint/` path, a wrong hash
 * included, is the caller's bare 404.
 */

export const OVERLAY_PATH = `${SQUINT_PATH_PREFIX}overlay-${OVERLAY_HASH}.js`;

const CACHE_FOREVER = "public, max-age=31536000, immutable";

/**
 * What goes first in every proxied page's <head>, after the referrer meta:
 * the page config, then the overlay as a classic, blocking script (no
 * `async`, `defer` or `type=module`), so its shim is in place before any of
 * the site's own scripts run.
 */
export function liveHeadMarkup(config: PageConfig): string {
  return `${pageConfigMarkup(config)}<script src="${OVERLAY_PATH}"></script>`;
}

/** The overlay script for a GET or HEAD of its path; null for anything else. */
export function overlayAssetResponse(
  pathname: string,
  method: string,
  appOrigin: string,
): Response | null {
  if (pathname !== OVERLAY_PATH || (method !== "GET" && method !== "HEAD")) return null;
  const headers = liveSecurityHeaders(appOrigin);
  headers.set("content-type", "text/javascript; charset=utf-8");
  headers.set("cache-control", CACHE_FOREVER);
  const body = Buffer.from(OVERLAY_SOURCE, "utf8");
  headers.set("content-length", String(body.byteLength));
  return new Response(method === "HEAD" ? null : body, { status: 200, headers });
}
