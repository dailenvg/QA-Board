import { createHmac } from "node:crypto";
import { rateLimitAddress, type RateDecision } from "../capture/rate-limit";
import type { Database } from "../db/database";
import type { Queryable } from "./migrate";
import { serverKey } from "./server-key";

/**
 * The rate limit on guest link passwords, shared by every server instance
 * through Postgres: 5 wrong passwords per link and address (a review link's
 * in 037, a folder link's in 066), and 30 per address across every link of
 * both kinds, in 15 minutes. No link ever locks for everyone: only the address
 * guessing waits.
 */

export const PASSWORD_WINDOW_MS = 15 * 60 * 1000;
export const MAX_FAILURES_PER_LINK = 5;
export const MAX_FAILURES_PER_ADDRESS = 30;
/** Attempts older than this are deleted; well past the window. */
const KEEP_ATTEMPTS_MS = 24 * 60 * 60 * 1000;

const ADDRESS_INFO = "squint/share-password-address/v1";

/**
 * Which link, a review link's share (037) or a folder link (066), and which
 * address (as `addressKey` stores it).
 */
export type PasswordAttemptKey =
  { shareId: string; ipHash: string } | { folderLinkId: string; ipHash: string };

export type PasswordClaim = { ok: true; attemptId: string } | ({ ok: false } & RateDecision);

/** Where a kind of link keeps its attempts, and the column naming the link. */
interface AttemptTable {
  table: string;
  link: string;
}

const SHARE_ATTEMPTS: AttemptTable = { table: "squint_share_password_attempts", link: "share_id" };
const FOLDER_ATTEMPTS: AttemptTable = { table: "folder_share_password_attempts", link: "link_id" };
const ATTEMPT_TABLES = [SHARE_ATTEMPTS, FOLDER_ATTEMPTS] as const;

/** The key's table, and its link's id. */
function attemptsOf(key: PasswordAttemptKey): { attempts: AttemptTable; linkId: string } {
  return "shareId" in key
    ? { attempts: SHARE_ATTEMPTS, linkId: key.shareId }
    : { attempts: FOLDER_ATTEMPTS, linkId: key.folderLinkId };
}

/**
 * How an address is stored: an HMAC keyed from `AUTH_SECRET`, never the
 * address itself (an unkeyed hash of an IPv4 address is quickly reversed).
 * It's taken as `rateLimitAddress` counts it, so an IPv6 /64 is one address.
 */
export function addressKey(ip: string, secret: string | undefined = process.env.AUTH_SECRET) {
  return createHmac("sha256", serverKey(ADDRESS_INFO, secret))
    .update(rateLimitAddress(ip), "utf8")
    .digest("hex");
}

/**
 * When the `limit`-th most recent of `tries` (a query of attempts' `at`, given
 * the window's start as the placeholder it's called with) ages out (epoch ms),
 * or null when there are fewer than `limit` in the window.
 */
async function blockedUntil(
  tx: Queryable,
  tries: (since: string) => string,
  values: unknown[],
  limit: number,
  now: number,
): Promise<number | null> {
  const since = values.length + 1;
  const { rows } = await tx.query<{ at: Date }>(
    `SELECT at FROM (${tries(`$${since}`)}) AS tries
     ORDER BY at DESC OFFSET $${since + 1} LIMIT 1`,
    [...values, new Date(now - PASSWORD_WINDOW_MS), limit - 1],
  );
  return rows[0] ? new Date(rows[0].at).getTime() + PASSWORD_WINDOW_MS : null;
}

/**
 * The address's (`$1`) attempts at links of both kinds, as one count: tries at
 * folder links never buy an address more at review links, or the reverse.
 */
const addressTries = (since: string) =>
  ATTEMPT_TABLES.map(
    ({ table }) => `SELECT at FROM ${table} WHERE ip_hash = $1 AND at > ${since}`,
  ).join(" UNION ALL ");

/**
 * Claims a password attempt before the password is checked, so the limits
 * hold however many guesses arrive at once: under a transaction-scoped
 * advisory lock on the address (both limits count only its attempts, so its
 * claims take turns, at review links and folder links alike), it counts
 * failures and attempts still being checked, then either refuses (with when to
 * retry) or records this attempt. The row stays as a failure unless
 * `releasePasswordClaim` removes it after the right password. Refused attempts
 * aren't recorded, so waiting works.
 */
export function claimPasswordAttempt(
  db: Database,
  key: PasswordAttemptKey,
  now: number,
): Promise<PasswordClaim> {
  const { attempts, linkId } = attemptsOf(key);
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `squint:share-password:${key.ipHash}`,
    ]);
    const byLink = await blockedUntil(
      tx,
      (since) =>
        `SELECT at FROM ${attempts.table}
         WHERE ${attempts.link} = $1 AND ip_hash = $2 AND at > ${since}`,
      [linkId, key.ipHash],
      MAX_FAILURES_PER_LINK,
      now,
    );
    const byAddress = await blockedUntil(
      tx,
      addressTries,
      [key.ipHash],
      MAX_FAILURES_PER_ADDRESS,
      now,
    );
    const until = Math.max(byLink ?? 0, byAddress ?? 0);
    if (until > now) {
      return { ok: false, retryAfterSeconds: Math.ceil((until - now) / 1000) };
    }
    const { rows } = await tx.query<{ id: string | number }>(
      `INSERT INTO ${attempts.table} (${attempts.link}, ip_hash, at)
       VALUES ($1, $2, $3) RETURNING id`,
      [linkId, key.ipHash, new Date(now)],
    );
    return { ok: true, attemptId: String(rows[0]?.id) };
  });
}

/**
 * After the right password: drops this attempt's claim and the address's
 * earlier failures on this link (it starts over there), and prunes old rows
 * of links of its kind. The address keeps its failures on other links.
 */
export async function releasePasswordClaim(
  db: Queryable,
  key: PasswordAttemptKey,
  attemptId: string,
  now: number,
): Promise<void> {
  const { attempts, linkId } = attemptsOf(key);
  await db.query(
    `DELETE FROM ${attempts.table}
     WHERE id = $1 OR (${attempts.link} = $2 AND ip_hash = $3) OR at < $4`,
    [attemptId, linkId, key.ipHash, new Date(now - KEEP_ATTEMPTS_MS)],
  );
}

/**
 * Deletes attempts older than a day, at review links and folder links alike,
 * for the daily cleanup, so failures don't pile up while nobody enters a right
 * password (`releasePasswordClaim` prunes only after one). Answers how many it
 * deleted.
 */
export async function prunePasswordAttempts(db: Queryable, now: number): Promise<number> {
  let count = 0;
  for (const { table } of ATTEMPT_TABLES) {
    const { rows } = await db.query<{ count: number }>(
      `WITH gone AS (
         DELETE FROM ${table} WHERE at < $1 RETURNING 1
       )
       SELECT count(*)::int AS count FROM gone`,
      [new Date(now - KEEP_ATTEMPTS_MS)],
    );
    count += rows[0]?.count ?? 0;
  }
  return count;
}
