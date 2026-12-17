/**
 * The page's config, `window.__SQUINT_LIVE__`, which the proxy defines
 * (read-only, frozen) in an inline script right before the overlay's
 * (apps/demo/lib/live-proxy/page-config.ts). Its values come from the
 * ticket, never from the request. Read once, at boot, before any of the
 * site's own scripts run.
 */
export interface PageConfig {
  /** The only origin the overlay posts to and takes messages from. */
  appOrigin: string;
  /** When the ticket ends (ms since the epoch): the latest any page cookie may live. */
  expiresAt: number;
  /** The site's real origin, which the shim turns back into relative URLs. */
  upstreamOrigin: string;
}

/** `value` when it's exactly an http(s) origin. */
function origin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === value ? value : null;
  } catch {
    return null;
  }
}

/** The config, or null when it's missing or malformed (then the overlay does nothing). */
export function readConfig(win: Window): PageConfig | null {
  const raw: unknown = (win as Window & { __SQUINT_LIVE__?: unknown }).__SQUINT_LIVE__;
  if (typeof raw !== "object" || raw === null) return null;
  const { appOrigin, expiresAt, upstreamOrigin } = raw as Record<string, unknown>;
  const app = origin(appOrigin);
  const upstream = origin(upstreamOrigin);
  if (!app || !upstream || typeof expiresAt !== "number" || !isFinite(expiresAt)) return null;
  return { appOrigin: app, expiresAt, upstreamOrigin: upstream };
}
