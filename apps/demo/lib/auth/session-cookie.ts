import { authOrigin, type AuthEnv } from "./auth-url";

/**
 * The session cookie: its name, its options, and the one parser that reads
 * it. No Node imports: middleware reads it too.
 *
 * Its name comes from Squint's auth origin (`authOrigin`). Over https it's
 * `__Host-squint_session`: browsers then take it only with Secure, Path=/ and
 * no Domain, so a page on another subdomain of the app's domain (a live
 * website, `t<ticket>.live.<app domain>`) can't set one that shadows it. Over
 * plain http (local development and the e2e server) it stays
 * `squint_session`, since `__Host-` needs Secure.
 */

/** The name over plain http; over https, the name of the cookie from before `__Host-`. */
export const PLAIN_SESSION_COOKIE = "squint_session";

/** The name over https. */
export const HOST_SESSION_COOKIE = `__Host-${PLAIN_SESSION_COOKIE}`;

/** Sessions last 30 days from their last use. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Plain http on this machine (local dev and the e2e server): the only place
 * cookies go without Secure, which would keep them from ever coming back.
 */
export function isLocalHttp(url: URL): boolean {
  return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
}

/**
 * Whether the session cookie carries the `__Host-` prefix: Squint's auth
 * origin is https. A malformed auth URL counts as https, the safer name.
 */
export function hostPrefixedSession(env: AuthEnv = process.env): boolean {
  try {
    return authOrigin(env).protocol === "https:";
  } catch {
    return true;
  }
}

/** The session cookie's name: `HOST_SESSION_COOKIE` over https, else `PLAIN_SESSION_COOKIE`. */
export function sessionCookieName(env: AuthEnv = process.env): string {
  return hostPrefixedSession(env) ? HOST_SESSION_COOKIE : PLAIN_SESSION_COOKIE;
}

/**
 * httpOnly, SameSite=Lax, Path=/ with no Domain, Priority=High, for 30 days.
 * Secure always with the `__Host-` name (which requires it), and otherwise
 * everywhere except plain http on this machine (`isLocalHttp`).
 */
export function sessionCookieOptions(url: URL, env: AuthEnv = process.env) {
  return {
    httpOnly: true,
    secure: hostPrefixedSession(env) || !isLocalHttp(url),
    sameSite: "lax",
    path: "/",
    priority: "high",
    maxAge: SESSION_TTL_MS / 1000,
  } as const;
}

/** What the setters need of `NextResponse.cookies`. */
interface CookieJar {
  set(name: string, value: string, options: ReturnType<typeof sessionCookieOptions>): unknown;
}

/** Sets the session cookie to `token` on a response (`url`, the request's). */
export function setSessionCookie(response: { cookies: CookieJar }, token: string, url: URL): void {
  response.cookies.set(sessionCookieName(), token, sessionCookieOptions(url));
}

/** Clears the session cookie on a response (`url`, the request's), with the attributes it was set with. */
export function clearSessionCookie(response: { cookies: CookieJar }, url: URL): void {
  response.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(url), maxAge: 0 });
}

/**
 * Over https, clears the cookie from before the `__Host-` name when the
 * request carries one, with the attributes it was set with (Secure, Path=/,
 * no Domain). Its value is never read, let alone copied into the new name:
 * a cookie without the prefix may have been set by another subdomain. Its
 * session simply ends here, and the member signs in again once.
 */
export function expirePlainSessionCookie(
  response: { cookies: CookieJar },
  cookieHeader: string | null,
  url: URL,
): void {
  if (!hostPrefixedSession() || cookieValues(cookieHeader, PLAIN_SESSION_COOKIE).length === 0) {
    return;
  }
  response.cookies.set(PLAIN_SESSION_COOKIE, "", {
    ...sessionCookieOptions(url),
    secure: true,
    maxAge: 0,
  });
}

/** ASCII space and horizontal tab at either end: what RFC 6265 trims, and nothing else. */
const COOKIE_WHITESPACE = /^[ \t]+|[ \t]+$/g;

function trimCookieWhitespace(value: string): string {
  return value.replace(COOKIE_WHITESPACE, "");
}

/** `value` URL-decoded, as Next reads cookies; as it is when it doesn't decode. */
function decodeCookieValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Every value a `Cookie` header gives cookie `name`, decoded, in order. Names
 * match exactly and case-sensitively, trimmed of ASCII space and tab only
 * (never other Unicode whitespace, which JS `trim()` would strip), and a pair
 * without `=` has no name at all (RFC 6265bis), so it never matches.
 */
export function cookieValues(cookieHeader: string | null, name: string): string[] {
  const values: string[] = [];
  for (const pair of cookieHeader?.split(";") ?? []) {
    const split = pair.indexOf("=");
    if (split === -1) continue;
    if (trimCookieWhitespace(pair.slice(0, split)) !== name) continue;
    values.push(decodeCookieValue(trimCookieWhitespace(pair.slice(split + 1))));
  }
  return values;
}

/**
 * The session cookie's value in a `Cookie` header, decoded, or null. Only
 * the current name (`sessionCookieName`) is read. Two different values under
 * that name (which a browser sends only when something planted one) read as
 * no session at all rather than either of them.
 */
export function sessionTokenOf(cookieHeader: string | null): string | null {
  const distinct = new Set(cookieValues(cookieHeader, sessionCookieName()));
  if (distinct.size !== 1) return null;
  const [value] = distinct;
  return value || null;
}
