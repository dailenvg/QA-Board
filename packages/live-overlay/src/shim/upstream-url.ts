/**
 * The site's own absolute URLs, made relative so they stay on the ticket
 * host (D2): `https://acme.com/api/items?x=1` becomes `/api/items?x=1` when
 * the site is `https://acme.com`. Only that exact origin is rewritten; every
 * other URL (another scheme, host or port, a relative one) is left as it is.
 */
export function relativeToUpstream(url: string, upstreamOrigin: string, base: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return url;
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.origin !== upstreamOrigin) return url;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/** Whether `url` is written as an absolute URL (so it's worth parsing at all). */
function looksAbsolute(url: string): boolean {
  return /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

/** For the shim's patches: strings and URL objects rewritten, anything else left alone. */
export function rewriteInput(input: unknown, upstreamOrigin: string, base: string): unknown {
  if (input instanceof URL) return relativeToUpstream(input.href, upstreamOrigin, base);
  if (typeof input !== "string" || !looksAbsolute(input)) return input;
  return relativeToUpstream(input, upstreamOrigin, base);
}
