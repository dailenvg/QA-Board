import type { Queryable } from "../share/migrate";
import type { NotifyKind } from "./send-kinds";

/**
 * The daily caps on notification emails (D36, D33), on the database's clock.
 * The day is the UTC calendar day. Each cap counts the emails of its own
 * kinds of send (`capKinds`: client emails, batches and digests alike, or
 * team emails), sent since 00:00 UTC or leased right now (a lease may reach
 * Resend at any moment). Checked when a send is claimed and again, under
 * `CAP_LOCK`, when it's leased; over its cap a send waits for the next
 * 00:00 UTC, never dropped, and never holds a send of the other cap.
 */

/** Today's 00:00 UTC, as SQL. */
export const UTC_DAY_START = "(date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')";

/** The next 00:00 UTC, as SQL: when a held send is due again. */
export const NEXT_UTC_MIDNIGHT = `(${UTC_DAY_START} + interval '1 day')`;

/** One advisory lock for every lease, so the cap's count and the lease can't fall apart. */
export const CAP_LOCK = "squint:notify:cap";

/** Today's notification emails of `kinds` (see above), leaving out the send `exceptId`. */
export async function emailsToday(
  db: Queryable,
  kinds: readonly NotifyKind[],
  exceptId: string | null = null,
): Promise<number> {
  const { rows } = await db.query<{ used: number }>(
    `SELECT COALESCE(sum(email_count), 0)::int AS used FROM notify_sends
     WHERE ($1::uuid IS NULL OR id <> $1::uuid) AND kind = ANY($2::text[])
       AND ((state = 'sent' AND sent_at >= ${UTC_DAY_START})
         OR (state IN ('pending', 'unknown') AND attempts > 0 AND next_attempt_at > now()))`,
    [exceptId, kinds],
  );
  return rows[0]?.used ?? 0;
}
