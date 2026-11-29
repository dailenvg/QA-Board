import { randomUUID } from "node:crypto";
import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import type { OutgoingEmail } from "../email/resend";
import type { Queryable } from "../share/migrate";
import { lockMembersShared } from "../workspace/members/locks";
import { emailsToday, NEXT_UTC_MIDNIGHT } from "./daily-cap";
import type { NotifyMessage } from "./email";
import { loadMessage, type OutboxItem } from "./load-message";
import type { NotifyDeps } from "./notify-deps";
import { recipientEmail } from "./recipient-email";
import { recipientsFor, type Recipient } from "./settings";

/**
 * Claiming a project's outbox rows into frozen sends (plan §4.3 step 3), on
 * the database's clock. The first email of a burst goes at once; after that
 * a project gets at most one batch every `THROTTLE` from its last claim,
 * unless a sign-off is waiting, which always goes at once and carries the
 * batch with it.
 */

/** A project's batches are this far apart, from one claim to the next. */
export const THROTTLE = "5 minutes";

/** Resend's batch maximum: more recipients are split over several sends. */
export const MAX_EMAILS_PER_SEND = 100;

/**
 * An email as a send freezes it, rendered for its one recipient
 * (`recipientEmail`): their account rides along, never sent.
 */
export interface FrozenEmail extends OutgoingEmail {
  userId: string;
}

interface PendingRow extends OutboxItem {
  id: string;
}

const lockKey = (workspaceId: string, projectId: string) =>
  `squint:notify:${workspaceId}:${projectId}`;

async function pendingRows(tx: Queryable, workspaceId: string, projectId: string) {
  const { rows } = await tx.query<PendingRow>(
    `SELECT id::text AS id, share_id, kind, item_id FROM guest_notifications
     WHERE workspace_id = $1 AND project_id = $2 AND claimed_at IS NULL ORDER BY id`,
    [workspaceId, projectId],
  );
  return rows;
}

async function throttled(tx: Queryable, workspaceId: string, projectId: string) {
  const { rows } = await tx.query(
    `SELECT 1 FROM notify_throttle
     WHERE workspace_id = $1 AND project_id = $2 AND last_claimed_at > now() - interval '${THROTTLE}'`,
    [workspaceId, projectId],
  );
  return rows.length > 0;
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < list.length; start += size) out.push(list.slice(start, start + size));
  return out;
}

interface Batch {
  workspaceId: string;
  projectId: string;
  message: NotifyMessage;
  from: string | null;
}

/**
 * Recipients per send: Resend's batch maximum, and never more than the daily
 * cap, so no single send is too big to ever fit in a day.
 */
export function sendSize(cap: number): number {
  return Math.max(1, Math.min(MAX_EMAILS_PER_SEND, Math.floor(cap)));
}

/**
 * Inserts one frozen send per `sendSize(cap)` recipients, each email
 * rendered for its recipient, each send with its own id (its idempotency
 * key): `pending`, or `held` until the next 00:00 UTC
 * when today's count (sent or leased, `emailsToday`) plus it would pass the
 * cap (logged). Pending sends aren't counted yet: delivery checks the cap
 * again as each one is leased. Answers their ids.
 */
async function freezeSends(
  tx: Queryable,
  batch: Batch,
  recipients: readonly Recipient[],
  deps: Pick<NotifyDeps, "cap" | "env">,
): Promise<string[]> {
  const { cap } = deps;
  const used = await emailsToday(tx);
  const ids: string[] = [];
  for (const group of chunks(recipients, sendSize(cap))) {
    const id = randomUUID();
    const emails = group.map((recipient) =>
      recipientEmail(batch.message, batch, recipient, deps.env),
    );
    const held = used + emails.length > cap;
    if (held) console.warn("squint notify: send held until 00:00 UTC (daily cap)");
    await tx.query(
      `INSERT INTO notify_sends
         (id, kind, workspace_id, project_id, emails, email_count, state, next_attempt_at)
       VALUES ($1, 'batch', $2, $3, $4::jsonb, $5, $6,
         CASE WHEN $6 = 'held' THEN ${NEXT_UTC_MIDNIGHT} ELSE now() END)`,
      [
        id,
        batch.workspaceId,
        batch.projectId,
        JSON.stringify(emails),
        emails.length,
        held ? "held" : "pending",
      ],
    );
    ids.push(id);
  }
  return ids;
}

/** Marks the rows taken (with the first send, if any) and restarts the project's throttle. */
async function claim(
  tx: Queryable,
  batch: Omit<Batch, "message" | "from">,
  rows: PendingRow[],
  sendId: string | null,
) {
  await tx.query(
    `UPDATE guest_notifications SET claimed_at = now(), send_id = $2
     WHERE id = ANY($1::bigint[]) AND claimed_at IS NULL`,
    [rows.map((row) => row.id), sendId],
  );
  await tx.query(
    `INSERT INTO notify_throttle (workspace_id, project_id, last_claimed_at) VALUES ($1, $2, now())
     ON CONFLICT (workspace_id, project_id) DO UPDATE SET last_claimed_at = EXCLUDED.last_claimed_at`,
    [batch.workspaceId, batch.projectId],
  );
}

/**
 * Claims the project's waiting outbox rows, in one transaction under the
 * project's advisory lock, so concurrent flushes take turns and the second
 * finds them gone or throttled; then the workspace's members lock, shared,
 * from reading the recipients to freezing their sends. Within `THROTTLE` of the last claim it
 * leaves them (unless one is a sign-off). Otherwise it renders the email
 * for each of the owner and the members set to As they come, freezes them into sends,
 * and marks the rows and the throttle even when nothing was sent (no
 * recipients, or every item deleted since). Answers the new sends' ids.
 */
export function flushProject(
  db: Database,
  workspaceId: string,
  projectId: string,
  deps: NotifyDeps,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      lockKey(workspaceId, projectId),
    ]);
    const rows = await pendingRows(tx, workspaceId, projectId);
    if (rows.length === 0) return [];
    const signOff = rows.some((row) => row.kind === "sign-off");
    if (!signOff && (await throttled(tx, workspaceId, projectId))) return [];
    // Recipients hold still until the sends are frozen: an Off, an unsubscribe or a removal
    // (`lockMembers`) either commits before this reads them or waits and then prunes these sends.
    await lockMembersShared(tx, workspaceId);
    const recipients = await recipientsFor(tx, workspaceId, "immediate");
    const loaded = recipients.length
      ? await loadMessage(tx, workspaceId, projectId, rows, deps)
      : null;
    const project = { workspaceId, projectId };
    const sends = loaded
      ? await freezeSends(
          tx,
          { ...project, message: loaded.message, from: loaded.from },
          recipients,
          deps,
        )
      : [];
    await claim(tx, project, rows, sends[0] ?? null);
    return sends;
  });
}

/** What `flushDue` did: projects it flushed, and the sends they made. */
export interface FlushReport {
  projects: number;
  sends: string[];
  failed: number;
}

/**
 * Flushes up to `limit` projects whose waiting rows are due (never claimed,
 * past their throttle, or with a sign-off), the longest waiting first, until
 * `deadline` (epoch ms). A project that fails is logged by kind and left for
 * the next run.
 */
export async function flushDue(
  db: Database,
  deps: NotifyDeps,
  { limit, deadline }: { limit: number; deadline: number },
): Promise<FlushReport> {
  const { rows } = await db.query<{ workspace_id: string; project_id: string }>(
    `SELECT outbox.workspace_id, outbox.project_id FROM guest_notifications AS outbox
     LEFT JOIN notify_throttle AS throttle
       ON throttle.workspace_id = outbox.workspace_id AND throttle.project_id = outbox.project_id
     WHERE outbox.claimed_at IS NULL AND (throttle.last_claimed_at IS NULL
       OR throttle.last_claimed_at <= now() - interval '${THROTTLE}' OR outbox.kind = 'sign-off')
     GROUP BY outbox.workspace_id, outbox.project_id
     ORDER BY min(outbox.created_at), outbox.workspace_id, outbox.project_id
     LIMIT $1`,
    [limit],
  );
  const report: FlushReport = { projects: 0, sends: [], failed: 0 };
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    try {
      report.sends.push(...(await flushProject(db, row.workspace_id, row.project_id, deps)));
      report.projects += 1;
    } catch (error) {
      report.failed += 1;
      console.error(`squint notify: a flush failed (${describeError(error)})`);
    }
  }
  return report;
}
