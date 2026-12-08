import { createHash, createHmac, randomBytes } from "node:crypto";
import { isLocalHttp } from "../auth/session-cookie";
import { REVIEWER_NAME_MAX_AGE } from "../share-client/reviewer-name";
import { cookieValues } from "./guest-pass";
import { serverKey } from "./server-key";

/**
 * A guest's reactor cookie (D4): who reacted on one review link, so they can take their own
 * reaction back. An HttpOnly cookie per link, holding 32 random bytes, set by the guest's first
 * reaction and sent again with each one after, so its 90 days slide while they react. Only its
 * hash is stored (the reaction's actor key), so a key can't be turned back into a cookie. A
 * project on a folder link has its own, as its own share.
 */

const NAME_INFO = "squint/reactor-cookie/v1";
const COOKIE_PREFIX = "squint_reactor_";
/** 32 random bytes, base64url. Anything else a request carries is no cookie at all. */
const VALUE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

type Secret = string | undefined;

/**
 * The cookie's name for one share: `squint_reactor_` and 22 characters keyed to the share's id
 * (from `AUTH_SECRET`), so the name gives away neither its token nor its id.
 */
export function reactorCookieName(shareId: string, secret: Secret = process.env.AUTH_SECRET) {
  const mac = createHmac("sha256", serverKey(NAME_INFO, secret)).update(`name\n${shareId}`, "utf8");
  return COOKIE_PREFIX + mac.digest().subarray(0, 16).toString("base64url");
}

/** A new cookie value: 32 random bytes, base64url (43 characters). */
export function newReactorValue(): string {
  return randomBytes(32).toString("base64url");
}

/** The actor key a cookie value is stored as: `g` and 22 characters of its SHA-256. */
export function reactorKey(value: string): string {
  return `g${createHash("sha256").update(value, "utf8").digest("base64url").slice(0, 22)}`;
}

/** The share's reactor cookie in a `Cookie` header, when one has the right shape; else null. */
export function presentedReactor(
  cookieHeader: string | null,
  shareId: string,
  secret: Secret = process.env.AUTH_SECRET,
): string | null {
  const name = reactorCookieName(shareId, secret);
  return cookieValues(cookieHeader, name).find((value) => VALUE_SHAPE.test(value)) ?? null;
}

/**
 * The actor key of the share's reactor cookie in a `Cookie` header, for reading a guest's view
 * (`mine`), or null: no cookie, or none that's right, or no `AUTH_SECRET` to name it by. Never
 * throws, so a view always answers.
 */
export function reactorKeyOf(
  cookieHeader: string | null,
  shareId: string,
  secret: Secret = process.env.AUTH_SECRET,
): string | null {
  try {
    const value = presentedReactor(cookieHeader, shareId, secret);
    return value && reactorKey(value);
  } catch {
    return null;
  }
}

/**
 * HttpOnly, SameSite=Lax, for the whole site, for 90 days from now (as a reviewer's name).
 * Secure except on local plain http.
 */
export function reactorCookieOptions(url: URL) {
  return {
    httpOnly: true,
    secure: !isLocalHttp(url),
    sameSite: "lax",
    path: "/",
    maxAge: REVIEWER_NAME_MAX_AGE,
  } as const;
}
