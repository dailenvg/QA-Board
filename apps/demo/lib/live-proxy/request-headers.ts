/**
 * Browser → upstream request headers, by allowlist. Only the names below are
 * ever read, so the browser's `Cookie` (B1, D10; never parsed, whatever its
 * size, R21a), `Authorization` (N5), `Proxy-*`, `X-Forwarded-*` and every
 * header Vercel adds about the viewer (address, location) never reach the
 * site. Site access is added server-side (PR 5), never from the browser.
 */

/** Forwarded as the browser sent them. */
const FORWARDED = [
  "accept",
  "accept-language",
  "cache-control",
  "pragma",
  "content-type",
  "content-language",
  "if-match",
  "if-none-match",
  "if-modified-since",
  "if-unmodified-since",
  "if-range",
  "range",
  "user-agent",
  "dnt",
  "upgrade-insecure-requests",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-user",
  "sec-purpose",
  "purpose",
  // The page's own same-origin requests: XHR markers and CSRF tokens.
  "x-requested-with",
  "x-csrf-token",
  "x-xsrf-token",
  "x-csrftoken",
  // Next.js client routing on proxied Next sites (D25's RSC fetch).
  "rsc",
  "next-router-state-tree",
  "next-router-prefetch",
  "next-router-segment-prefetch",
  "next-url",
  "next-action",
] as const;

/** Encodings the proxy can decode before rewriting a body; others the upstream mustn't pick. */
const DECODABLE_ENCODINGS = new Set(["gzip", "deflate", "br", "identity"]);

export interface RequestHeaderOptions {
  /** `https://t<label>.<live domain>`: the origin the browser sees. */
  ticketOrigin: string;
  /** The upstream origin fixed at mint, as `URL.origin` writes it. */
  upstreamOrigin: string;
}

/** The browser's Accept-Encoding, limited to encodings the proxy can decode. */
function acceptEncoding(value: string | null): string | null {
  if (value === null) return null;
  const kept = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => DECODABLE_ENCODINGS.has(part.split(";")[0]?.trim().toLowerCase() ?? ""));
  return kept.length > 0 ? kept.join(", ") : "identity";
}

/** Origin from the ticket host becomes the upstream's; `null` and other origins pass as sent. */
function origin(value: string | null, options: RequestHeaderOptions): string | null {
  if (value === null) return null;
  return value === options.ticketOrigin ? options.upstreamOrigin : value;
}

/**
 * A Referer from the ticket host, moved to the upstream origin (same path);
 * any other Referer is dropped. Our `no-referrer` policy means browsers
 * shouldn't send one at all.
 */
function referer(value: string | null, options: RequestHeaderOptions): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    if (url.origin !== options.ticketOrigin) return null;
    return new URL(`${url.pathname}${url.search}`, options.upstreamOrigin).href;
  } catch {
    return null;
  }
}

/**
 * `same-site` means the request came from the app or another ticket (they
 * share the ticket host's site), which is another site to the upstream.
 * `same-origin`, `cross-site` and `none` hold as they are.
 */
function fetchSite(value: string | null): string | null {
  return value === "same-site" ? "cross-site" : value;
}

/** The headers to send upstream for one browser request. */
export function upstreamRequestHeaders(
  incoming: Headers,
  options: RequestHeaderOptions,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of FORWARDED) {
    const value = incoming.get(name);
    if (value !== null) headers[name] = value;
  }
  const rewritten = {
    "accept-encoding": acceptEncoding(incoming.get("accept-encoding")),
    origin: origin(incoming.get("origin"), options),
    "sec-fetch-site": fetchSite(incoming.get("sec-fetch-site")),
    referer: referer(incoming.get("referer"), options),
  };
  for (const [name, value] of Object.entries(rewritten)) {
    if (value !== null) headers[name] = value;
  }
  return headers;
}
