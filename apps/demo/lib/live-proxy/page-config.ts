import { scriptLiteral } from "./script-literal";

/**
 * What every proxied HTML page gets first in its <head>, right after the
 * proxy's referrer meta: Squint's config for the page, as
 * `window.__SQUINT_LIVE__`, read-only and fixed before any of the site's own
 * scripts run, then the overlay's script (overlay-asset.ts), which boots from
 * it (D30). Its values come from the ticket, never from the request.
 */

/** Paths on a ticket host that are Squint's, never the site's (D30): the overlay's. */
export const SQUINT_PATH_PREFIX = "/__squint/";

export interface PageConfig {
  /** The ticket's `app_origin`: the only origin the page's messages go to. */
  appOrigin: string;
  /** When the ticket ends (ms since the epoch): no cookie the page sets may outlive it (S3). */
  expiresAt: number;
  /** The ticket's upstream origin: the overlay makes the site's absolute URLs relative (D2). */
  upstreamOrigin: string;
}

/** The marker on the config's script tag. */
export const PAGE_CONFIG_ATTRIBUTE = "data-squint-live";

/** The config's inline script, trusted markup for `HtmlRewriteOptions.headMarkup`. */
export function pageConfigMarkup(config: PageConfig): string {
  const value = scriptLiteral({
    appOrigin: config.appOrigin,
    expiresAt: config.expiresAt,
    upstreamOrigin: config.upstreamOrigin,
  });
  return `<script ${PAGE_CONFIG_ATTRIBUTE}>Object.defineProperty(window,"__SQUINT_LIVE__",{value:Object.freeze(${value})});</script>`;
}

/** Whether a request's path is one of Squint's own on the ticket host. */
export function isSquintPath(pathname: string): boolean {
  return pathname.startsWith(SQUINT_PATH_PREFIX);
}
