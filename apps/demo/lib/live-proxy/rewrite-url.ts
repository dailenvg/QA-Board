/**
 * The one URL rule every live-proxy rewriter shares (HTML, CSS, response
 * headers): a reference that names the upstream origin outright becomes
 * root-relative, so it stays on the ticket host. Paths are 1:1, so nothing
 * else changes. References to other origins, and `data:`, `blob:` or
 * `javascript:` ones, are left exactly as written.
 */

/** Where references resolve: the upstream origin fixed at mint, and the page's base URL. */
export interface RewriteContext {
  /** `https://example.com`, as `URL.origin` writes it: the only origin the ticket can reach. */
  upstreamOrigin: string;
  /** The upstream URL relative references resolve against (the page's, or its `<base>`). */
  baseUrl: string | URL;
}

/** The URL parser drops these anywhere in a URL, so a check must too. */
const TAB_OR_NEWLINE = /[\t\n\r]/g;
/** A scheme (`https:`) or an authority (`//host`, `\\host`): the reference names its own origin. */
const NAMES_ORIGIN = /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i;

/** `pathname + search + hash`, safe to resolve on another host. */
function rootRelative(url: URL): string {
  const path = `${url.pathname}${url.search}${url.hash}`;
  // `//evil.example/x` would read as another host; `/.//evil.example/x` stays a path here.
  return path.startsWith("//") ? `/.${path}` : path;
}

/** The URL `value` resolves to, or null when it doesn't parse. */
export function resolveReference(value: string, base: string | URL): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

/**
 * Whether `url` is on the upstream origin. http(s) only: `blob:https://site/…`
 * reports its inner URL's origin, but it isn't an address on the site.
 */
export function isUpstreamUrl(url: URL, upstreamOrigin: string): boolean {
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin === upstreamOrigin;
}

/**
 * Whether root-relative references resolve to the upstream origin. A page's
 * `<base href>` on another origin sends them there instead.
 */
function baseOnUpstream(context: RewriteContext): boolean {
  const base = resolveReference("", context.baseUrl);
  return base !== null && isUpstreamUrl(base, context.upstreamOrigin);
}

/**
 * Whether `value` loads through the proxy: it resolves to the upstream
 * origin and comes out relative, so it stays on the ticket host.
 */
export function loadsThroughProxy(value: string, context: RewriteContext): boolean {
  const url = resolveReference(value, context.baseUrl);
  return url !== null && isUpstreamUrl(url, context.upstreamOrigin) && baseOnUpstream(context);
}

/** `value` without the leading and trailing C0 controls and spaces the URL parser trims. */
function trimControls(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end -= 1;
  return value.slice(start, end);
}

/**
 * `value` made root-relative when it names the upstream origin outright
 * (`https://site/x`, `//site/x`); otherwise `value` unchanged. Relative
 * references already resolve to the same path on the ticket host. Under a
 * `<base>` on another origin a root-relative path would land there, so
 * upstream references are left as written.
 */
export function rewriteReference(value: string, context: RewriteContext): string {
  const cleaned = trimControls(value.replace(TAB_OR_NEWLINE, ""));
  if (!NAMES_ORIGIN.test(cleaned) || !baseOnUpstream(context)) return value;
  const url = resolveReference(cleaned, context.baseUrl);
  return url && isUpstreamUrl(url, context.upstreamOrigin) ? rootRelative(url) : value;
}

/** HTML's ASCII whitespace. */
const SPACE = /[\t\n\f\r ]/;

/**
 * A `srcset` (or `imagesrcset`, or a Link header's `imagesrcset`) with each
 * candidate's URL rewritten and everything else, descriptors and spacing,
 * kept as written. Follows the HTML candidate grammar: a URL runs to the
 * next whitespace, and trailing commas on it end the candidate.
 */
export function rewriteSrcset(value: string, context: RewriteContext): string {
  let out = "";
  let index = 0;
  while (index < value.length) {
    const leading = /^[\t\n\f\r ,]*/.exec(value.slice(index))?.[0] ?? "";
    out += leading;
    index += leading.length;
    if (index >= value.length) break;
    let end = index;
    while (end < value.length && !SPACE.test(value.charAt(end))) end += 1;
    let url = value.slice(index, end);
    const trailingCommas = /,*$/.exec(url)?.[0] ?? "";
    url = url.slice(0, url.length - trailingCommas.length);
    out += rewriteReference(url, context) + trailingCommas;
    index = end;
    if (trailingCommas) continue;
    const descriptors = descriptorRun(value, index);
    out += value.slice(index, descriptors);
    index = descriptors;
  }
  return out;
}

/** Where a candidate's descriptors end: the first comma outside parentheses. */
function descriptorRun(value: string, start: number): number {
  let depth = 0;
  for (let index = start; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) return index;
  }
  return value.length;
}

/**
 * A refresh value (`<meta http-equiv="refresh">` content, or the Refresh
 * header) as its delay part and its URL, quotes removed; `url` is null when
 * there is none.
 */
export function parseRefresh(value: string): { delay: string; url: string | null } {
  const match = /^(\s*[\d.]+\s*(?:[;,]\s*)?)(?:url\s*=\s*)?(.*)$/is.exec(value);
  if (!match) return { delay: value, url: null };
  const delay = match[1] ?? "";
  let url = (match[2] ?? "").trim();
  const quote = url.charAt(0);
  if (quote === '"' || quote === "'") {
    const close = url.indexOf(quote, 1);
    url = close === -1 ? url.slice(1) : url.slice(1, close);
  }
  return { delay, url: url === "" ? null : url };
}

/** A refresh value pointing at `url`, in the form browsers read. */
export function formatRefresh(delay: string, url: string): string {
  return `${delay.replace(/[\s;,]+$/, "")}; url=${url}`;
}
