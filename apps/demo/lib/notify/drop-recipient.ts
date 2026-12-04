import type { Queryable } from "../share/migrate";
import type { FrozenEmail } from "./flush";
import type { NotifyKind } from "./send-kinds";

/**
 * Taking someone out of emails already frozen into sends (D44): when they
 * unsubscribe, choose Off (or switch to the daily digest), are removed from
 * the workspace, or delete their account. Only sends never
 * tried are edited (`attempts = 0`, pending or held): a tried send may have
 * reached Resend under its key, so its bytes never change. It goes by the
 * recipient's account in each frozen email, never by an outbox row's
 * `send_id`, which names only the first of a split claim's sends.
 */

/** Whose emails, and from which sends. */
export interface DropScope {
  userId: string;
  /** That workspace's sends; every workspace's when left out (deleting the account). */
  workspaceId?: string;
  /**
   * Only sends of these kinds (B2): client activity Off `["batch", "digest"]`, a switch to the
   * daily digest `["batch"]`, team emails Off `["team"]`; every kind when left out (removal,
   * deleting the account).
   */
  kinds?: readonly NotifyKind[];
}

/** What changed: sends that lost the person, and of those, the ones left with nobody (cancelled). */
export interface DropReport {
  edited: number;
  cancelled: number;
}

/**
 * The untried sends holding the person, locked in id order. Under READ
 * COMMITTED, `FOR UPDATE` waits for a lease in progress (`deliver.ts` locks
 * the row too) and then checks this WHERE again against the row as the lease
 * left it, so a send leased meanwhile (`attempts` now 1) is skipped.
 */
const UNTRIED_SENDS = `SELECT id, emails FROM notify_sends
  WHERE ($2::uuid IS NULL OR workspace_id = $2::uuid)
    AND ($3::text[] IS NULL OR kind = ANY($3::text[]))
    AND attempts = 0 AND state IN ('pending', 'held')
    AND emails @> jsonb_build_array(jsonb_build_object('userId', $1::text))
  ORDER BY id
  FOR UPDATE`;

/**
 * Removes the person's emails from the untried sends in `scope`, in the
 * caller's transaction. A send keeps its other recipients' emails as they
 * were, with `email_count` lowered to match. A send left with nobody is
 * `cancelled` and otherwise unchanged: 061 holds `email_count` between 1
 * and 100, and a cancelled send is never leased or counted against the cap,
 * so its last email stays only until the daily cleanup deletes the row.
 */
export async function dropFromUntriedSends(tx: Queryable, scope: DropScope): Promise<DropReport> {
  const { rows } = await tx.query<{ id: string; emails: FrozenEmail[] }>(UNTRIED_SENDS, [
    scope.userId,
    scope.workspaceId ?? null,
    scope.kinds ?? null,
  ]);
  const report: DropReport = { edited: 0, cancelled: 0 };
  for (const send of rows) {
    const kept = send.emails.filter((email) => email.userId !== scope.userId);
    report.edited += 1;
    if (kept.length === 0) {
      report.cancelled += 1;
      await tx.query("UPDATE notify_sends SET state = 'cancelled' WHERE id = $1", [send.id]);
    } else {
      await tx.query("UPDATE notify_sends SET emails = $2::jsonb, email_count = $3 WHERE id = $1", [
        send.id,
        JSON.stringify(kept),
        kept.length,
      ]);
    }
  }
  return report;
}
