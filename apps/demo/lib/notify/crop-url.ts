import { createHmac, timingSafeEqual } from "node:crypto";
import { serverKey } from "../share/server-key";

/**
 * A comment's screenshot in a client activity email (D31): a signed image
 * URL, `/api/notify/crops/<payload>.<sig>`, never the link's token. The
 * payload is base64url JSON of the share's id, the comment's id and when the
 * URL stops working (epoch seconds, 30 days on); the signature an HMAC of it
 * keyed from `AUTH_SECRET`. Rotating `AUTH_SECRET` voids every URL sent.
 */

const CROP_INFO = "squint/notify-crop/v1";

/** How long an email's screenshot keeps loading. */
export const CROP_URL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** `<payload>.<HMAC-SHA256, base64url>`, the payload at most 512 characters. */
const TOKEN_SHAPE = /^([A-Za-z0-9_-]{1,512})\.([A-Za-z0-9_-]{43})$/;

/** What a share or comment id can be, as the share APIs take them. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface CropTarget {
  shareId: string;
  commentId: string;
}

function signature(payload: string, secret: string | undefined): Buffer {
  return createHmac("sha256", serverKey(CROP_INFO, secret)).update(payload, "utf8").digest();
}

/** The path segment for `target`'s crop, valid until `now + CROP_URL_TTL_MS`. */
export function cropToken(
  target: CropTarget,
  now: number,
  secret: string | undefined = process.env.AUTH_SECRET,
): string {
  const expires = Math.floor((now + CROP_URL_TTL_MS) / 1000);
  const payload = Buffer.from(
    JSON.stringify({ s: target.shareId, c: target.commentId, e: expires }),
  ).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

/** The crop's path on this site (`cropToken`). */
export function cropPath(
  target: CropTarget,
  now: number,
  secret: string | undefined = process.env.AUTH_SECRET,
): string {
  return `/api/notify/crops/${cropToken(target, now, secret)}`;
}

function parsePayload(payload: string): (CropTarget & { expires: number }) | null {
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object") return null;
    const { s, c, e } = value as Record<string, unknown>;
    if (typeof s !== "string" || typeof c !== "string" || typeof e !== "number") return null;
    if (!ID.test(s) || !ID.test(c) || !Number.isInteger(e)) return null;
    return { shareId: s, commentId: c, expires: e };
  } catch {
    return null;
  }
}

/**
 * The crop `token` names, when its signature matches (in constant time) and
 * it hasn't expired at `now`; null otherwise, whatever is wrong with it.
 */
export function verifyCropToken(
  token: string,
  now: number,
  secret: string | undefined = process.env.AUTH_SECRET,
): CropTarget | null {
  const match = TOKEN_SHAPE.exec(token);
  if (!match?.[1] || !match[2]) return null;
  const expected = signature(match[1], secret);
  const presented = Buffer.from(match[2], "base64url");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  const target = parsePayload(match[1]);
  if (!target || target.expires * 1000 <= now) return null;
  return { shareId: target.shareId, commentId: target.commentId };
}
