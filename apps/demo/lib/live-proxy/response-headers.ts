import type { IncomingHttpHeaders } from "node:http";
import {
  formatRefresh,
  isUpstreamUrl,
  parseRefresh,
  resolveReference,
  rewriteReference,
  rewriteSrcset,
  type RewriteContext,
} from "./rewrite-url";

/**
 * Upstream response headers → what the ticket host sends the browser. The
 * proxy owns framing, cookies, transport and referrer policy on the ticket
 * host, so the upstream's say on those is dropped; URLs in Location,
 * Refresh and Link are kept on the ticket host.
 */

/** The longest a non-HTML response may be cached in the browser, in seconds (§4.8). */
export const MAX_CACHE_SECONDS = 3600;

const DROPPED = new Set([
  // Framing and isolation: ours replace them, and the upstream's would block the frame.
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
  "cross-origin-opener-policy",
  "cross-origin-opener-policy-report-only",
  "cross-origin-embedder-policy",
  "cross-origin-embedder-policy-report-only",
  "origin-agent-cluster",
  // Cookies and storage: the ticket host shares a site with the app (D10, S3).
  "set-cookie",
  "set-cookie2",
  "clear-site-data",
  // Transport the proxy speaks for itself.
  "strict-transport-security",
  "alt-svc",
  "report-to",
  "reporting-endpoints",
  "nel",
  // No browser login prompt on our domain (N5); our policy is the only one (B2).
  "www-authenticate",
  "referrer-policy",
  // Service workers are refused on ticket hosts (D26).
  "service-worker-allowed",
  // Replaced below.
  "cache-control",
  "x-robots-tag",
  "x-content-type-options",
  // Hop by hop.
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** No longer true once the body is rewritten and re-encoded as UTF-8. */
const BODY_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "accept-ranges",
  "content-md5",
]);

export interface ResponseHeaderOptions {
  /** The app's origin (the ticket's `app_origin`): the only page that may frame the ticket. */
  appOrigin: string;
  /** The upstream origin fixed at mint, as `URL.origin` writes it. */
  upstreamOrigin: string;
  /** The upstream URL that answered: Location, Refresh and Link resolve against it. */
  upstreamUrl: URL | string;
  /** The body is rewritten (HTML, CSS) and sent as UTF-8. */
  transformed: boolean;
}

/** `origin` when it's exactly a URL origin, so it can't add a directive to the CSP. */
function checkedOrigin(origin: string): string {
  const parsed = resolveReference(origin, "invalid:");
  if (!parsed || parsed.origin !== origin || !/^https?:$/.test(parsed.protocol)) {
    throw new Error("appOrigin must be an http(s) origin");
  }
  return origin;
}

/**
 * Headers every ticket-host response carries, proxied pages and
 * interstitials alike: framed only by the app, no referrer, not indexed.
 * `'self'` lets the site frame its own pages inside the ticket's frame (a
 * nested same-origin frame has every ancestor checked, the ticket host
 * included); nothing else on the live domain qualifies, since each ticket
 * host is its own origin.
 */
export function liveSecurityHeaders(appOrigin: string): Headers {
  return new Headers({
    "content-security-policy": `frame-ancestors 'self' ${checkedOrigin(appOrigin)}`,
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
    "origin-agent-cluster": "?1",
  });
}

function mimeType(contentType: string | undefined): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** `no-store` for HTML; otherwise private and at most an hour, never longer than upstream allows. */
export function cachePolicy(contentType: string | undefined, upstream: string | undefined): string {
  const directives = (upstream ?? "").toLowerCase();
  if (mimeType(contentType) === "text/html" || /\bno-store\b/.test(directives)) return "no-store";
  if (/\bno-cache\b/.test(directives)) return "private, no-cache";
  const maxAge = Number(/\bmax-age\s*=\s*"?(\d+)/.exec(directives)?.[1] ?? 0);
  return `private, max-age=${Math.min(maxAge, MAX_CACHE_SECONDS)}`;
}

/**
 * Location on the ticket host when it points at the upstream origin; dropped
 * otherwise (another host, `//host`, `/\host`, `javascript:`, unreadable), so
 * the browser is never sent off the proxy by a header. upstream.ts already
 * turns redirects to other origins into the left-site interstitial.
 */
function rewriteLocation(value: string, context: RewriteContext): string | null {
  const target = resolveReference(value, context.baseUrl);
  if (!target || !isUpstreamUrl(target, context.upstreamOrigin)) return null;
  return rewriteReference(value, context);
}

/** Refresh to the upstream origin becomes relative; to anywhere else it's dropped (N5). */
export function rewriteRefreshHeader(value: string, context: RewriteContext): string | null {
  const { delay, url } = parseRefresh(value);
  if (url === null) return value;
  const target = resolveReference(url, context.baseUrl);
  if (!target || !isUpstreamUrl(target, context.upstreamOrigin)) return null;
  return formatRefresh(delay, rewriteReference(target.href, context));
}

/** Splits on `separator` outside `<…>` and quoted strings. */
function splitOutside(value: string, separator: string): string[] {
  const parts: string[] = [];
  let current = "";
  let angle = false;
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (quoted && char === "\\") {
      current += char + value.charAt(index + 1);
      index += 1;
      continue;
    }
    if (char === '"' && !angle) quoted = !quoted;
    else if (char === "<" && !quoted) angle = true;
    else if (char === ">" && !quoted) angle = false;
    if (char === separator && !angle && !quoted) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2
    ? trimmed.slice(1, -1).replace(/\\(.)/g, "$1")
    : trimmed;
}

/** One link-value: its URL rewritten, `referrerpolicy` removed (B2), `imagesrcset` rewritten. */
function rewriteLinkValue(linkValue: string, context: RewriteContext): string {
  const [target = "", ...params] = splitOutside(linkValue, ";");
  const url = /^\s*<([^>]*)>\s*$/.exec(target)?.[1];
  if (url === undefined) return linkValue;
  const kept = params.flatMap((param) => {
    const [name = "", ...rest] = param.split("=");
    // `referrerpolicy*` is RFC 8187's extended form of the same parameter.
    const key = name.trim().toLowerCase().replace(/\*$/, "");
    if (key === "referrerpolicy") return [];
    if (key !== "imagesrcset" || rest.length === 0) return [param];
    const srcset = rewriteSrcset(unquote(rest.join("=")), context);
    return [`${name}="${srcset.replace(/["\\]/g, "\\$&")}"`];
  });
  const rewrittenTarget = target.replace(/<[^>]*>/, () => `<${rewriteReference(url, context)}>`);
  return [rewrittenTarget, ...kept].join(";");
}

export function rewriteLinkHeader(value: string, context: RewriteContext): string {
  return splitOutside(value, ",")
    .map((linkValue) => rewriteLinkValue(linkValue, context))
    .join(",");
}

/** Header names the Connection header lists: hop by hop too. */
function connectionListed(headers: IncomingHttpHeaders): Set<string> {
  const listed = [headers.connection ?? ""].flat().join(",");
  return new Set(
    listed
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );
}

function rewriteValue(name: string, value: string, context: RewriteContext): string | null {
  if (name === "location") return rewriteLocation(value, context);
  if (name === "refresh") return rewriteRefreshHeader(value, context);
  if (name === "link") return rewriteLinkHeader(value, context);
  return value;
}

/** The headers to send for one proxied response. */
export function proxyResponseHeaders(
  upstream: IncomingHttpHeaders,
  options: ResponseHeaderOptions,
): Headers {
  const context: RewriteContext = {
    upstreamOrigin: options.upstreamOrigin,
    baseUrl: options.upstreamUrl,
  };
  const listed = connectionListed(upstream);
  const headers = new Headers();
  for (const [rawName, rawValue] of Object.entries(upstream)) {
    const name = rawName.toLowerCase();
    if (rawValue === undefined || DROPPED.has(name) || listed.has(name)) continue;
    if (options.transformed && BODY_HEADERS.has(name)) continue;
    for (const value of [rawValue].flat()) {
      const rewritten = rewriteValue(name, value, context);
      if (rewritten !== null) headers.append(name, rewritten);
    }
  }
  const contentType = upstream["content-type"];
  if (options.transformed && contentType) {
    headers.set("content-type", `${mimeType(contentType)}; charset=utf-8`);
  }
  headers.set("cache-control", cachePolicy(contentType, upstream["cache-control"]));
  liveSecurityHeaders(options.appOrigin).forEach((value, name) => headers.set(name, value));
  return headers;
}
