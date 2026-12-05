import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { lockMembersShared } from "../workspace/members/locks";
import { emailsToday } from "./daily-cap";
import type { RecipientLinks } from "./email";
import { insertSend } from "./insert-send";
import { loadTeamMessage } from "./load-team-message";
import type { NotifyDeps } from "./notify-deps";
import { recipientEmail } from "./recipient-email";
import { TEAM_KINDS } from "./send-kinds";
import { teamRecipient } from "./settings";
import { renderTeamEmail } from "./team-email";

/**
 * Claiming a member's team outbox rows (064) into one frozen send (plan
 * §4.4), on the database's clock. The first email of a burst goes at once;
 * after that a member gets at most one every `MEMBER_THROTTLE` from their
 * last claimed email. Items that no longer stand, or that nobody is set to
 * get, are claimed with no send, so they never come back.
 */

/** A member's team emails are this far apart, from one claimed email to the next. */
export const MEMBER_THROTTLE = "5 minutes";

const lockKey = (workspaceId: string, userId: string) =>
  `squint:notify:member:${workspaceId}:${userId}`;

async function pendingIds(tx: Queryable, workspaceId: string, userId: string): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM member_notifications
     WHERE workspace_id = $1 AND user_id = $2 AND claimed_at IS NULL ORDER BY id`,
    [workspaceId, userId],
  );
  return rows.map((row) => row.id);
}

async function throttled(tx: Queryable, workspaceId: string, userId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM member_notify_throttle
     WHERE workspace_id = $1 AND user_id = $2
       AND last_claimed_at > now() - interval '${MEMBER_THROTTLE}'`,
    [workspaceId, userId],
  );
  return rows.length > 0;
}

/**
 * Marks `ids` claimed, but only those still unclaimed, and answers those:
 * all a flush may send. A second claimer that read the same rows waits on
 * their row locks, then finds them claimed and gets nothing.
 */
async function claim(tx: Queryable, ids: readonly string[]): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE member_notifications SET claimed_at = now()
     WHERE id = ANY($1::bigint[]) AND claimed_at IS NULL RETURNING id::text AS id`,
    [ids],
  );
  return rows.map((row) => row.id);
}

/** Points the claimed rows at their send, and restarts the member's throttle. */
async function markSent(
  tx: Queryable,
  member: { workspaceId: string; userId: string },
  ids: readonly string[],
  sendId: string,
) {
  await tx.query("UPDATE member_notifications SET send_id = $2 WHERE id = ANY($1::bigint[])", [
    ids,
    sendId,
  ]);
  await tx.query(
    `INSERT INTO member_notify_throttle (user_id, workspace_id, last_claimed_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id, workspace_id) DO UPDATE SET last_claimed_at = EXCLUDED.last_claimed_at`,
    [member.userId, member.workspaceId],
  );
}

/**
 * Claims the member's waiting rows and freezes their email, in one
 * transaction: under the member's advisory lock, so concurrent flushes (the
 * one after a write and the cron's) take turns and the second finds the rows
 * gone or throttled; then the workspace's members lock, shared, from reading
 * their setting to freezing the send, so an Off, an unsubscribe or a removal
 * either commits first or waits and then prunes it. Within `MEMBER_THROTTLE`
 * of their last email it leaves the rows. Otherwise it claims them, only
 * those still unclaimed (`claim`), and when they're set to As they come and
 * any still stand, renders one email and freezes it as a `team` send:
 * `pending`, or `held` until 00:00 UTC when it would pass the team cap.
 * Answers the send's id, or null when there's none.
 */
export function flushMember(
  db: Database,
  workspaceId: string,
  userId: string,
  deps: NotifyDeps,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      lockKey(workspaceId, userId),
    ]);
    const pending = await pendingIds(tx, workspaceId, userId);
    if (pending.length === 0 || (await throttled(tx, workspaceId, userId))) return null;
    await lockMembersShared(tx, workspaceId);
    const recipient = await teamRecipient(tx, workspaceId, userId);
    const claimed = await claim(tx, pending);
    if (!recipient || claimed.length === 0) return null;
    const loaded = await loadTeamMessage(tx, workspaceId, userId, claimed, deps);
    if (!loaded) return null;
    const render = (links: RecipientLinks) => renderTeamEmail(loaded.message, links);
    const envelope = { workspaceId, from: loaded.from, unsubscribes: "team_activity" } as const;
    const email = recipientEmail(render, envelope, recipient, deps.env);
    const held = (await emailsToday(tx, TEAM_KINDS)) + 1 > deps.teamCap;
    const send = { kind: "team", workspaceId, projectId: null, emails: [email] } as const;
    const sendId = await insertSend(tx, send, held);
    await markSent(tx, { workspaceId, userId }, claimed, sendId);
    return sendId;
  });
}

/** What `flushDueMembers` did: members it flushed, and the sends they made. */
export interface MemberFlushReport {
  members: number;
  sends: string[];
  failed: number;
}

/**
 * Flushes up to `limit` members whose waiting rows are due (past their
 * throttle, or never emailed), the longest waiting first, until `deadline`
 * (epoch ms); only `workspaceId`'s when it's given. A member whose flush
 * fails is logged by kind and left for the next run.
 */
export async function flushDueMembers(
  db: Database,
  deps: NotifyDeps,
  {
    limit,
    deadline,
    workspaceId = null,
  }: { limit: number; deadline: number; workspaceId?: string | null },
): Promise<MemberFlushReport> {
  const { rows } = await db.query<{ workspace_id: string; user_id: string }>(
    `SELECT outbox.workspace_id, outbox.user_id FROM member_notifications AS outbox
     LEFT JOIN member_notify_throttle AS throttle
       ON throttle.workspace_id = outbox.workspace_id AND throttle.user_id = outbox.user_id
     WHERE outbox.claimed_at IS NULL AND ($2::uuid IS NULL OR outbox.workspace_id = $2::uuid)
       AND (throttle.last_claimed_at IS NULL
         OR throttle.last_claimed_at <= now() - interval '${MEMBER_THROTTLE}')
     GROUP BY outbox.workspace_id, outbox.user_id
     ORDER BY min(outbox.created_at), outbox.workspace_id, outbox.user_id
     LIMIT $1`,
    [limit, workspaceId],
  );
  const report: MemberFlushReport = { members: 0, sends: [], failed: 0 };
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    try {
      const sent = await flushMember(db, row.workspace_id, row.user_id, deps);
      if (sent) report.sends.push(sent);
      report.members += 1;
    } catch (error) {
      report.failed += 1;
      console.error(`squint notify: a member's flush failed (${describeError(error)})`);
    }
  }
  return report;
}
