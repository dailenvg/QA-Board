import { createHmac, timingSafeEqual } from "node:crypto";
import { serverKey } from "../share/server-key";
import { UNSUBSCRIBE_KINDS, type UnsubscribeKind } from "./choices";

export type { UnsubscribeKind } from "./choices";

/**
 * An email's unsubscribe token (D32): base64url JSON of the recipient's
 * account, the workspace, the setting it turns off and a version, then an
 * HMAC of it keyed from `AUTH_SECRET`. It never expires, so an old email's
 * link keeps working; rotating `AUTH_SECRET` voids them all. Each kind of
 * email carries its own (D35): a token turns off only its own setting.
 */

const UNSUBSCRIBE_INFO = "squint/notify-unsubscribe/v1";

const isKind = (value: unknown): value is UnsubscribeKind =>
  UNSUBSCRIBE_KINDS.some((kind) => kind === value);

const VERSION = 1;

/** `<payload>.<HMAC-SHA256, base64url>`, the payload at most 256 characters. */
const TOKEN_SHAPE = /^([A-Za-z0-9_-]{1,256})\.([A-Za-z0-9_-]{43})$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whose emails from which workspace a token stops. */
export interface UnsubscribeTarget {
  userId: string;
  workspaceId: string;
}

/** A target and the setting its token turns off. */
export interface UnsubscribeClaim extends UnsubscribeTarget {
  kind: UnsubscribeKind;
}

function signature(payload: string, secret: string | undefined): Buffer {
  return createHmac("sha256", serverKey(UNSUBSCRIBE_INFO, secret)).update(payload, "utf8").digest();
}

/** The token that turns off `target`'s emails of `kind`: client activity ones unless it says. */
export function unsubscribeToken(
  target: UnsubscribeTarget & { kind?: UnsubscribeKind },
  secret: string | undefined = process.env.AUTH_SECRET,
): string {
  const kind = target.kind ?? "guest_activity";
  const payload = Buffer.from(
    JSON.stringify({ u: target.userId, w: target.workspaceId, k: kind, v: VERSION }),
  ).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

function parsePayload(payload: string): UnsubscribeClaim | null {
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object") return null;
    const { u, w, k, v } = value as Record<string, unknown>;
    if (!isKind(k) || v !== VERSION) return null;
    if (typeof u !== "string" || typeof w !== "string" || !UUID.test(u) || !UUID.test(w)) {
      return null;
    }
    return { userId: u, workspaceId: w, kind: k };
  } catch {
    return null;
  }
}

/**
 * Who, where and which setting `token` names, when its signature matches (in
 * constant time), spelled exactly as `unsubscribeToken` writes it, and its
 * kind is one of `UNSUBSCRIBE_KINDS`; null otherwise, whatever is wrong with
 * it. Throws only without `AUTH_SECRET`.
 */
export function verifyUnsubscribeToken(
  token: string,
  secret: string | undefined = process.env.AUTH_SECRET,
): UnsubscribeClaim | null {
  const match = TOKEN_SHAPE.exec(token);
  if (!match?.[1] || !match[2]) return null;
  const expected = signature(match[1], secret);
  const presented = Buffer.from(match[2], "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  // Decoding ignores the last character's two unused bits: only the one spelling we write counts.
  if (presented.toString("base64url") !== match[2]) return null;
  return parsePayload(match[1]);
}
