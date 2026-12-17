import type { z } from "zod";
import {
  clientAddress,
  createRateLimiter,
  rateLimitAddress,
  type RateLimitConfig,
} from "../capture/rate-limit";
import { SHARE_LIMITS } from "./schemas";
import type { Failure } from "./service";

export { EDIT_KEY_HEADER, OWNER_KEY_HEADER } from "./http-headers";

/** The header that keeps an answer out of every cache. */
export const NO_STORE = { "cache-control": "no-store" };

/** Per-IP brakes, per server instance. */
export const SHARE_RATE_LIMITS = {
  create: { limit: 10, windowMs: 60_000 },
  ownerWrite: { limit: 300, windowMs: 60_000 },
  ownerRead: { limit: 600, windowMs: 60_000 },
  clientComment: { limit: 20, windowMs: 60_000 },
  /** A client changing their own comments' words (4.12): as many as new comments. */
  clientEdit: { limit: 20, windowMs: 60_000 },
  /** A client's reply in a comment's thread (D22): as many as new comments. */
  clientReply: { limit: 20, windowMs: 60_000 },
  /**
   * A guest's comment reaction on or off (D13): many more than comments, as a reviewer working
   * through a thread toggles, undoes and picks again, and an office may share one address.
   */
  clientReact: { limit: 120, windowMs: 60_000 },
  clientCapture: { limit: 6, windowMs: 60_000 },
  /**
   * A guest starting a live website session (D22): one ticket per viewing session, plus
   * re-mints when one ends and retries.
   */
  clientLive: { limit: 30, windowMs: 60_000 },
  /** A member starting a live website session (D22): as a guest's. */
  memberLive: { limit: 30, windowMs: 60_000 },
  /** A guest finishing the review: once a review, plus a few retries. */
  clientSignOff: { limit: 5, windowMs: 60_000 },
  clientRead: { limit: 600, windowMs: 60_000 },
  /** A brake before Postgres's own password limit (`password-attempts.ts`), which is the real one. */
  clientUnlock: { limit: 30, windowMs: 60_000 },
  /**
   * Per-link preview cards: each one is a full render. Over it, the generic card's bytes
   * (already rendered) answer instead, so an unfurl never breaks.
   */
  card: { limit: 60, windowMs: 60_000 },
  /** Accepting a workspace invite: a brake only, since the link's 256-bit token is the gate. */
  join: { limit: 20, windowMs: 60_000 },
  /** The notify cron (every 5 minutes): a brake in front of its bearer secret. */
  notifyCron: { limit: 30, windowMs: 60_000 },
  /** The daily digest's cron (twice each morning): a brake in front of its bearer secret. */
  notifyDigest: { limit: 30, windowMs: 60_000 },
  /** Screenshots in client activity emails, as inboxes (and their image proxies) load them. */
  notifyCrop: { limit: 240, windowMs: 60_000 },
  /**
   * Unsubscribe links from client activity emails, and the one-click posts mail providers send
   * for them (RFC 8058): a brake only, since the signed token is the gate.
   */
  notifyUnsubscribe: { limit: 60, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitConfig>;

export type LimitName = keyof typeof SHARE_RATE_LIMITS;

const LIMITS = Object.fromEntries(
  Object.entries(SHARE_RATE_LIMITS).map(([name, config]) => [name, createRateLimiter(config)]),
) as Record<LimitName, ReturnType<typeof createRateLimiter>>;

/** Limits that count an IPv6 address per /64, as the password limit behind them does. */
const PER_NETWORK: ReadonlySet<LimitName> = new Set(["clientUnlock"]);

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/** Unknown share, revoked link and wrong key all answer the same, saying nothing more. */
export function notFound(): Response {
  return json({ error: "not-found" }, 404);
}

/**
 * A client link whose workspace the Squint admin suspended: still a 404, as a
 * link that doesn't open, but `paused`, so the guest's page says the review
 * isn't available right now instead of that the link is gone. Nothing of the
 * share comes with it.
 */
export function paused(): Response {
  return json({ error: "paused" }, 404);
}

/**
 * A password-protected link asked for without a valid guest pass: 401
 * `password-required`, whatever was asked for, so nothing about the share
 * shows until its password is entered (`POST /api/s/<token>/unlock`).
 */
export function passwordRequired(): Response {
  return json({ error: "password-required" }, 401);
}

export function failure({ status, error }: Failure): Response {
  return json({ error }, status);
}

/**
 * Runs a route's work; if storage throws (database down, Blob upload refused),
 * answers a JSON 500 `{ error: "storage" }` instead of an empty error page.
 */
export async function guardStorage(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    console.error("Squint share storage failed", error);
    return json({ error: "storage" }, 500);
  }
}

/** A 429 when the caller is over `name`'s limit, else null. */
export function rateLimit(request: Request, name: LimitName): Response | null {
  const address = clientAddress(request.headers);
  const key = PER_NETWORK.has(name) ? rateLimitAddress(address) : address;
  const decision = LIMITS[name](key, Date.now());
  if (decision.ok) return null;
  return Response.json(
    { error: "rate-limited" },
    { status: 429, headers: { ...NO_STORE, "retry-after": String(decision.retryAfterSeconds) } },
  );
}

/** Reads at most `max` bytes of the body; null when it's bigger. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; response: Response };

/** Parses a JSON value with a zod schema; 400 with the first issue's path when it doesn't fit. */
export function validate<T>(schema: z.ZodType<T>, value: unknown): Parsed<T> {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  const issue = result.error.issues[0];
  const where = issue?.path.join(".") || "body";
  return { ok: false, response: json({ error: "invalid", field: where }, 400) };
}

/** A JSON body, size-limited, validated. */
export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<Parsed<T>> {
  const bytes = await readBytes(request, SHARE_LIMITS.jsonBytes);
  if (!bytes) return { ok: false, response: json({ error: "too-large" }, 413) };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, response: json({ error: "invalid-json" }, 400) };
  }
  return validate(schema, value);
}

const IMAGE_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "accept-ranges": "bytes",
};

/** `bytes=<start>-<end?>` from a Range header; null when absent or not a single plain range. */
export function parseRange(
  header: string | null,
  total: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match?.[1]) return null;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : total - 1;
  return start <= end && start < total ? { start, end: Math.min(end, total - 1) } : null;
}

/**
 * Image bytes for a browser: private, never cached, never sniffed, inert if
 * opened directly. A `Range` request gets at most `SHARE_LIMITS.transferBytes`
 * (206), so big images download in parts under Vercel's 4.5 MB response limit.
 */
export function imageResponse(
  bytes: Uint8Array,
  contentType: string,
  range: string | null,
): Response {
  const total = bytes.length;
  const wanted = parseRange(range, total);
  if (range && !wanted && total > 0) {
    return new Response(null, {
      status: 416,
      headers: { ...IMAGE_HEADERS, "content-range": `bytes */${total}` },
    });
  }
  if (!wanted) {
    return new Response(new Uint8Array(bytes), {
      headers: { ...IMAGE_HEADERS, "content-type": contentType },
    });
  }
  const end = Math.min(wanted.end, wanted.start + SHARE_LIMITS.transferBytes - 1);
  return new Response(bytes.slice(wanted.start, end + 1), {
    status: 206,
    headers: {
      ...IMAGE_HEADERS,
      "content-type": contentType,
      "content-range": `bytes ${wanted.start}-${end}/${total}`,
    },
  });
}
