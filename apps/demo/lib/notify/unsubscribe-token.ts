import { createHmac, timingSafeEqual } from "node:crypto";
import { serverKey } from "../share/server-key";

/**
 * A client activity email's unsubscribe token (D32): base64url JSON of the
 * recipient's account, the workspace, the setting it turns off and a
 * version, then an HMAC of it keyed from `AUTH_SECRET`. It never expires, so
 * an old email's link keeps working; rotating `AUTH_SECRET` voids them all.
 */

const UNSUBSCRIBE_INFO = "squint/notify-unsubscribe/v1";

/** The only setting a token turns off today. */
const KIND = "guest_activity";

const VERSION = 1;

/** `<payload>.<HMAC-SHA256, base64url>`, the payload at most 256 characters. */
const TOKEN_SHAPE = /^([A-Za-z0-9_-]{1,256})\.([A-Za-z0-9_-]{43})$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whose emails from which workspace a token stops. */
export interface UnsubscribeTarget {
  userId: string;
  workspaceId: string;
}

function signature(payload: string, secret: string | undefined): Buffer {
  return createHmac("sha256", serverKey(UNSUBSCRIBE_INFO, secret)).update(payload, "utf8").digest();
}

/** The token that turns off `target`'s client activity emails. */
export function unsubscribeToken(
  target: UnsubscribeTarget,
  secret: string | undefined = process.env.AUTH_SECRET,
): string {
  const payload = Buffer.from(
    JSON.stringify({ u: target.userId, w: target.workspaceId, k: KIND, v: VERSION }),
  ).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

function parsePayload(payload: string): UnsubscribeTarget | null {
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object") return null;
    const { u, w, k, v } = value as Record<string, unknown>;
    if (k !== KIND || v !== VERSION) return null;
    if (typeof u !== "string" || typeof w !== "string" || !UUID.test(u) || !UUID.test(w)) {
      return null;
    }
    return { userId: u, workspaceId: w };
  } catch {
    return null;
  }
}

/**
 * Who and where `token` names, when its signature matches (in constant time),
 * spelled exactly as `unsubscribeToken` writes it, and it's an unsubscribe
 * from client activity emails; null otherwise,
 * whatever is wrong with it. Throws only without `AUTH_SECRET`.
 */
export function verifyUnsubscribeToken(
  token: string,
  secret: string | undefined = process.env.AUTH_SECRET,
): UnsubscribeTarget | null {
  const match = TOKEN_SHAPE.exec(token);
  if (!match?.[1] || !match[2]) return null;
  const expected = signature(match[1], secret);
  const presented = Buffer.from(match[2], "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  // Decoding ignores the last character's two unused bits: only the one spelling we write counts.
  if (presented.toString("base64url") !== match[2]) return null;
  return parsePayload(match[1]);
}
