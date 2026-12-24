import type { SiteAccess } from "../live/site-access-schema";

/**
 * Saved site access as the request headers that carry it (D36): a custom
 * header as named, Vercel's bypass secret, and a username and password as
 * Basic authorization (RFC 7617, UTF-8). Vercel's `x-vercel-set-bypass-cookie`
 * is never sent: it answers with a cookie and a redirect, and the proxy drops
 * upstream cookies (D10) and never sends the browser's, so the bypass header
 * goes on every request instead. Server code only: these never reach a browser.
 */
export function siteAccessHeaders(access: SiteAccess): Record<string, string> {
  const headers: Record<string, string> = {};
  if (access.header) headers[access.header.name.toLowerCase()] = access.header.value;
  if (access.vercel) headers["x-vercel-protection-bypass"] = access.vercel.secret;
  if (access.basic) {
    const { username, password } = access.basic;
    headers.authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  }
  return headers;
}
