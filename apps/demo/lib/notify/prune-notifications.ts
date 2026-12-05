import type { Queryable } from "../share/migrate";

/**
 * Outbox rows and sends are kept this long, then the daily cleanup deletes
 * them, with the addresses and client words frozen in the sends (R16). By
 * then a send has long passed Resend's key window and the 7-day held limit.
 */
export const NOTIFY_KEEP_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * Deletes outbox rows (client and team) and sends older than `NOTIFY_KEEP_MS`.
 * Answers how many rows it deleted.
 */
export async function pruneNotifications(db: Queryable, now: number): Promise<number> {
  const cutoff = new Date(now - NOTIFY_KEEP_MS);
  const count = async (table: string) => {
    const { rows } = await db.query<{ count: number }>(
      `WITH gone AS (DELETE FROM ${table} WHERE created_at < $1 RETURNING 1)
       SELECT count(*)::int AS count FROM gone`,
      [cutoff],
    );
    return rows[0]?.count ?? 0;
  };
  const outbox = (await count("guest_notifications")) + (await count("member_notifications"));
  return outbox + (await count("notify_sends"));
}
