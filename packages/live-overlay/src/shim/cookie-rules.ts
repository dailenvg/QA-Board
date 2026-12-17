/**
 * The rules for cookies a proxied page sets (B1, S3, R21a). Ticket hosts
 * share a site with the app (`t<label>.live.squintreview.app`), so a cookie
 * with any `Domain=` would reach the app and every other ticket host: every
 * page cookie is made host-only. None may outlive the ticket, so a page can't
 * leave cookies behind in the app's jar. And the host's cookies stay under
 * `COOKIE_BUDGET_BYTES` in all, so a page can't grow the requests it sends
 * past the platform's header limit.
 */

/** The most a ticket host's cookies may add up to, as its pages see them. */
export const COOKIE_BUDGET_BYTES = 4096;

/** The earliest date a cookie can carry: setting it deletes the cookie. */
const EPOCH = new Date(0).toUTCString();

export interface PageCookie {
  /** The write as it goes to the browser. */
  text: string;
  /** The cookie's `name=value`, as `document.cookie` will read it back. */
  pair: string;
  /** The write deletes the cookie (its lifetime is already over). */
  deletes: boolean;
}

function attributeName(attribute: string): string {
  const equals = attribute.indexOf("=");
  return (equals === -1 ? attribute : attribute.slice(0, equals)).trim().toLowerCase();
}

function attributeValue(attribute: string): string {
  const equals = attribute.indexOf("=");
  return equals === -1 ? "" : attribute.slice(equals + 1).trim();
}

/**
 * When a cookie written now would end, as the browser reads its attributes
 * (RFC 6265 5.2): `Max-Age` wins over `Expires`, and neither means a
 * session cookie (Infinity). Unreadable values are ignored, as browsers do.
 */
function lifetimeEnd(attributes: string[], now: number): number {
  let maxAge: number | null = null;
  let expires: number | null = null;
  for (const attribute of attributes) {
    const name = attributeName(attribute);
    const value = attributeValue(attribute);
    if (name === "max-age" && /^-?\d+$/.test(value)) maxAge = Number(value);
    if (name === "expires" && !isNaN(Date.parse(value))) expires = Date.parse(value);
  }
  if (maxAge !== null) return maxAge <= 0 ? -Infinity : now + maxAge * 1000;
  return expires === null ? Infinity : expires;
}

/**
 * A `document.cookie` write made host-only (every `Domain` attribute
 * dropped) and ending no later than `expiresAt`: its own `Max-Age` and
 * `Expires` give way to one `Expires`, the earlier of the two. A write whose
 * lifetime is already over still deletes. Every other attribute is kept.
 */
export function pageCookie(write: string, expiresAt: number, now: number): PageCookie {
  const [pair = "", ...attributes] = write.split(";");
  const kept = attributes.filter((attribute) => {
    const name = attributeName(attribute);
    return name !== "domain" && name !== "max-age" && name !== "expires";
  });
  const end = lifetimeEnd(attributes, now);
  const deletes = end <= now;
  const until = deletes ? EPOCH : new Date(Math.min(end, expiresAt)).toUTCString();
  return { text: [pair, ...kept, ` Expires=${until}`].join(";"), pair: pair.trim(), deletes };
}

/** A cookie's name as the browser files it: the text before `=`, or "" for a nameless one. */
function cookieName(pair: string): string {
  const equals = pair.indexOf("=");
  return equals === -1 ? "" : pair.slice(0, equals).trim();
}

const encoder = new TextEncoder();

/** UTF-8 length, as the bytes go out in a Cookie header. */
function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Each cookie's size by name, from `document.cookie`'s `a=1; b=2`. */
function jarOf(cookies: string): Map<string, number> {
  const jar = new Map<string, number>();
  for (const pair of cookies.split(";")) {
    const trimmed = pair.trim();
    if (trimmed) jar.set(cookieName(trimmed), byteLength(trimmed));
  }
  return jar;
}

/** What the cookies add up to in a header: each pair, and `; ` between them. */
function total(jar: Map<string, number>): number {
  let sum = 0;
  jar.forEach((size) => (sum += size));
  return jar.size === 0 ? 0 : sum + 2 * (jar.size - 1);
}

/**
 * Whether a write fits the budget (R21a), given the host's cookies as
 * `document.cookie` reads them. A write may always shrink or keep the total
 * (deleting, or overwriting with something no bigger); otherwise the total
 * after it must stay within `COOKIE_BUDGET_BYTES`. HttpOnly cookies and
 * other paths' cookies aren't visible to the page, so this is the page's
 * own view: enough to keep a page's own writes in check.
 */
export function fitsCookieBudget(cookies: string, cookie: PageCookie): boolean {
  const jar = jarOf(cookies);
  const before = total(jar);
  const name = cookieName(cookie.pair);
  jar.delete(name);
  if (!cookie.deletes && cookie.pair) jar.set(name, byteLength(cookie.pair));
  const after = total(jar);
  return after <= COOKIE_BUDGET_BYTES || after <= before;
}
