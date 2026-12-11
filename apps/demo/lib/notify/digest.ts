import { firstLine } from "@/components/viewer/first-line";
import { openWorkspace } from "../auth/memberships";
import { authOrigin } from "../auth/auth-url";
import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import { isReactionId, REACTION_IDS, type ReactionId } from "../reactions/reaction-set";
import { OVERVIEW_HREF } from "../routes";
import type { Queryable } from "../share/migrate";
import { SHARE_ANSWERS } from "../share/share-sql";
import { lockMembersShared } from "../workspace/members/locks";
import { emailsToday } from "./daily-cap";
import { deliver, type Delivery } from "./deliver";
import { digestCutoff } from "./digest-cutoff";
import {
  renderDigestEmail,
  type DigestMessage,
  type DigestProject,
  type DigestReactions,
} from "./digest-email";
import type { RecipientLinks } from "./email";
import { insertSend } from "./insert-send";
import { loadMessage, projectContext, type OutboxItem } from "./load-message";
import type { NotifyDeps } from "./notify-deps";
import { recipientEmail } from "./recipient-email";
import { CLIENT_KINDS } from "./send-kinds";
import { recipientsFor, type MemberRef } from "./settings";

/**
 * The daily digest (plan §4.3, D28, D48-D50): once a day, after 7:00 New
 * York time, each member set to Daily digest gets one email with the
 * workspace's client activity since their last one. The claim is their
 * settings row's `digest_sent_through`, the end of the span their last digest
 * covered: `SETTLE` before the database's now() as the digest is frozen into
 * a send, in the same transaction. They're due while it's more than `SETTLE`
 * before the most recent 7:00 (`digestCutoff`), so a claim made just after
 * 7:00 isn't due again that morning. A digest with nothing in it
 * is never sent; the claim still moves on. Every daily member has a settings
 * row, since no role starts on the digest (`ROLE_DEFAULT`).
 */

/** The run stops starting new work after this; the rest of its 60 seconds is headroom. */
export const DIGEST_BUDGET_MS = 45_000;

/** Most members one run looks at; anyone past it waits for the next run, with a longer span. */
export const DIGEST_RUN_LIMIT = 1000;

/** With nothing on record, a member's first digest covers this much (D28). */
const FIRST_SPAN = "24 hours";

/**
 * How long a span's end trails the claim. An outbox row is stamped with its
 * transaction's start, so one still committing as the claim reads would fall
 * inside the span unseen, and outside the next one: ending each span this
 * far back leaves it to the next digest instead.
 */
export const SETTLE = "2 minutes";

/** Where a span claimed now ends (SQL): `SETTLE` before the database's now(). */
const SPAN_END = `(now() - interval '${SETTLE}')`;

/**
 * The database's clock now: the cutoff is taken from the same clock that
 * stamps the claims and the outbox rows.
 */
async function databaseNow(db: Queryable): Promise<Date> {
  const { rows } = await db.query<{ now: number }>(
    "SELECT (extract(epoch FROM now()) * 1000)::float8 AS now",
  );
  return new Date(rows[0]?.now ?? Date.now());
}

/**
 * Members set to Daily digest, in open workspaces, with accounts not
 * deleted, whose last span (or switch to it) ended more than `SETTLE` before
 * `cutoff`, or who have none: the longest waiting first.
 */
export async function dueDigests(db: Queryable, cutoff: Date, limit: number): Promise<MemberRef[]> {
  const { rows } = await db.query<{ user_id: string; workspace_id: string }>(
    `SELECT setting.user_id, setting.workspace_id
     FROM member_notification_settings AS setting
     JOIN users AS account ON account.id = setting.user_id AND account.deleted_at IS NULL
     JOIN workspaces AS workspace ON workspace.id = setting.workspace_id
     WHERE setting.guest_activity = 'daily' AND ${openWorkspace("workspace")}
       AND (setting.digest_sent_through IS NULL
         OR setting.digest_sent_through < $1::timestamptz - interval '${SETTLE}')
     ORDER BY setting.digest_sent_through NULLS FIRST, setting.workspace_id, setting.user_id
     LIMIT $2`,
    [cutoff, limit],
  );
  return rows.map((row) => ({ userId: row.user_id, workspaceId: row.workspace_id }));
}

/**
 * Locks the member's settings row and, while they're still due, moves the
 * claim to the span's end (`SPAN_END`). Answers where the span starts (their
 * last span's end, or a day before this one's), as text so the database's
 * microseconds survive the trip; null when
 * they aren't due (another run claimed it first, or they left the digest).
 * The lock makes a second run wait here and then find the claim moved.
 */
async function claimSpan(tx: Queryable, member: MemberRef, cutoff: Date): Promise<string | null> {
  const { rows } = await tx.query<{ span_from: string }>(
    `SELECT COALESCE(digest_sent_through, ${SPAN_END} - interval '${FIRST_SPAN}')::text AS span_from
     FROM member_notification_settings
     WHERE user_id = $1 AND workspace_id = $2 AND guest_activity = 'daily'
       AND (digest_sent_through IS NULL OR digest_sent_through < $3::timestamptz - interval '${SETTLE}')
     FOR UPDATE`,
    [member.userId, member.workspaceId, cutoff],
  );
  const span = rows[0];
  if (!span) return null;
  await tx.query(
    `UPDATE member_notification_settings SET digest_sent_through = ${SPAN_END}
     WHERE user_id = $1 AND workspace_id = $2`,
    [member.userId, member.workspaceId],
  );
  return span.span_from;
}

interface SpanRow extends OutboxItem {
  id: string;
  project_id: string;
}

/** The workspace's outbox rows made after `spanFrom` and by `SPAN_END`, in the order they came. */
async function spanRows(tx: Queryable, workspaceId: string, spanFrom: string) {
  const { rows } = await tx.query<SpanRow>(
    `SELECT id::text AS id, project_id, share_id, kind, item_id FROM guest_notifications
     WHERE workspace_id = $1 AND created_at > $2::timestamptz AND created_at <= ${SPAN_END}
     ORDER BY id`,
    [workspaceId, spanFrom],
  );
  return rows;
}

/** One reaction on one comment or reply of a link, counted over the span's guests. */
interface SpanReaction {
  project_id: string;
  share_id: string;
  comment_id: string;
  reply_id: string | null;
  /** The comment's words (a reply's target is its comment). */
  body: string;
  reaction: string;
  count: number;
}

/**
 * Guests' reactions that went live in the span, counted per reaction on each comment or reply
 * and read by `reacted_at`, which only a reaction going live changes: a guest's rename or a
 * tombstone bumps `seq` alone, so a reaction is in one digest. Only workspace links that still
 * answer (`SHARE_ANSWERS`: a revoked link's rows are gone with it) and the link's visible
 * comments. Members' reactions (`comment_reactions`) are never read (D30). Oldest first.
 */
export async function spanReactions(tx: Queryable, workspaceId: string, spanFrom: string) {
  const { rows } = await tx.query<SpanReaction>(
    `SELECT squint_shares.project_id, reaction.share_id, reaction.comment_id, reaction.reply_id,
       comment.data->>'body' AS body, reaction.reaction, count(*)::int AS count
     FROM squint_shares
     JOIN squint_share_reactions AS reaction ON reaction.share_id = squint_shares.id
     JOIN squint_share_comments AS comment
       ON comment.share_id = reaction.share_id AND comment.id = reaction.comment_id
       AND NOT comment.pending
     WHERE squint_shares.workspace_id = $1 AND squint_shares.project_id IS NOT NULL
       AND ${SHARE_ANSWERS} AND NOT reaction.removed
       AND reaction.reacted_at > $2::timestamptz AND reaction.reacted_at <= ${SPAN_END}
     GROUP BY squint_shares.project_id, reaction.share_id, reaction.comment_id, reaction.reply_id,
       comment.data->>'body', reaction.reaction
     ORDER BY min(reaction.reacted_at), reaction.share_id, reaction.comment_id,
       reaction.reply_id NULLS FIRST, reaction.reaction`,
    [workspaceId, spanFrom],
  );
  return rows;
}

/** `rows` as one line per comment or reply, by project; each line's counts in set order. */
function reactionsByProject(rows: readonly SpanReaction[]): Map<string, DigestReactions[]> {
  const targets = new Map<
    string,
    { project: string; line: Omit<DigestReactions, "counts">; counts: Array<[ReactionId, number]> }
  >();
  for (const row of rows) {
    if (!isReactionId(row.reaction)) continue;
    const key = [row.share_id, row.comment_id, row.reply_id ?? ""].join("\u0000");
    const target = targets.get(key) ?? {
      project: row.project_id,
      line: { comment: firstLine(row.body), onReply: row.reply_id !== null },
      counts: [],
    };
    target.counts.push([row.reaction, row.count]);
    targets.set(key, target);
  }
  const byProject = new Map<string, DigestReactions[]>();
  for (const { project, line, counts } of targets.values()) {
    counts.sort(([a], [b]) => REACTION_IDS.indexOf(a) - REACTION_IDS.indexOf(b));
    byProject.set(project, [...(byProject.get(project) ?? []), { ...line, counts }]);
  }
  return byProject;
}

/** Sign-offs among `ids` that are still on record. */
async function signOffCount(tx: Queryable, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const { rows } = await tx.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM review_signoffs WHERE id::text = ANY($1)",
    [ids],
  );
  return rows[0]?.count ?? 0;
}

/** `rows` by project, the project with the latest row first. */
function byProject(rows: readonly SpanRow[]): SpanRow[][] {
  const groups = new Map<string, SpanRow[]>();
  for (const row of rows) {
    const group = groups.get(row.project_id);
    if (group) group.push(row);
    else groups.set(row.project_id, [row]);
  }
  const latest = (group: SpanRow[]) => BigInt(group.at(-1)?.id ?? 0);
  return [...groups.values()].sort((a, b) => (latest(b) > latest(a) ? 1 : -1));
}

/**
 * The digest for the workspace's `rows`, read as the batch email reads them
 * (`loadMessage`: items deleted or no longer visible are left out), and
 * `reactions`, the span's guest reactions, and the From it goes from; null when
 * nothing in it is left to say. A project with only reactions has its own block, after
 * the projects with items.
 */
async function loadDigest(
  tx: Queryable,
  workspaceId: string,
  rows: readonly SpanRow[],
  reactions: readonly SpanReaction[],
  deps: NotifyDeps,
): Promise<{ message: DigestMessage; from: string | null } | null> {
  const lines = reactionsByProject(reactions);
  const groups = new Map(byProject(rows).map((group) => [group[0]?.project_id ?? "", group]));
  const projects: DigestProject[] = [];
  let first: Awaited<ReturnType<typeof projectContext>> = null;
  for (const projectId of new Set([...groups.keys(), ...lines.keys()])) {
    const group = groups.get(projectId);
    const loaded = group ? await loadMessage(tx, workspaceId, projectId, group, deps) : null;
    const reacted = lines.get(projectId) ?? [];
    const context =
      loaded ?? (reacted.length ? await projectContext(tx, workspaceId, projectId, deps) : null);
    if (!context) continue;
    first ??= context;
    const message = loaded?.message;
    const signOffIds = (group ?? [])
      .filter((row) => row.kind === "sign-off")
      .map((row) => row.item_id);
    projects.push({
      name: context.message.project,
      href: context.message.projectHref,
      items: message?.items ?? [],
      reactions: reacted,
      signedOffBy: message?.signOff?.name ?? null,
      signOffs: message?.signOff ? await signOffCount(tx, signOffIds) : 0,
    });
  }
  if (!first) return null;
  const { message } = first;
  return {
    message: {
      workspace: message.workspace,
      overviewHref: new URL(OVERVIEW_HREF, authOrigin(deps.env)).toString(),
      settingsHref: message.settingsHref,
      brand: message.brand,
      projects,
    },
    from: first.from,
  };
}

/** What one member's claim came to: a send, a claim with nothing to say, or not due after all. */
export type DigestClaim = { kind: "send"; id: string } | { kind: "empty" } | { kind: "skipped" };

/**
 * Claims and freezes `member`'s digest in one transaction (D49). The
 * workspace's members lock comes first, shared, as a flush takes it, so an
 * Off, an unsubscribe or a removal (`lockMembers`) either commits before
 * this reads them, or waits and then takes them out of the new send. Then,
 * while they still get the digest and are due under their settings row's
 * lock, the claim moves to the span's end and the span's items are gathered. With
 * something to say, one email rendered for them is frozen into a send:
 * `pending`, or `held` until 00:00 UTC when it would pass today's cap.
 */
export function claimDigest(
  db: Database,
  member: MemberRef,
  cutoff: Date,
  deps: NotifyDeps,
): Promise<DigestClaim> {
  return db.transaction(async (tx): Promise<DigestClaim> => {
    const { userId, workspaceId } = member;
    await lockMembersShared(tx, workspaceId);
    const [recipient] = await recipientsFor(tx, workspaceId, "daily", userId);
    if (!recipient) return { kind: "skipped" };
    const spanFrom = await claimSpan(tx, member, cutoff);
    if (spanFrom === null) return { kind: "skipped" };
    const rows = await spanRows(tx, workspaceId, spanFrom);
    const reactions = await spanReactions(tx, workspaceId, spanFrom);
    const digest =
      rows.length || reactions.length
        ? await loadDigest(tx, workspaceId, rows, reactions, deps)
        : null;
    if (!digest) return { kind: "empty" };
    const render = (links: RecipientLinks) => renderDigestEmail(digest.message, links);
    const email = recipientEmail(render, { workspaceId, from: digest.from }, recipient, deps.env);
    const held = (await emailsToday(tx, CLIENT_KINDS)) + 1 > deps.cap;
    const send = { kind: "digest", workspaceId, projectId: null, emails: [email] } as const;
    return { kind: "send", id: await insertSend(tx, send, held) };
  });
}

/** What one digest run did: counts only, for the logs and the cron's answer. */
export interface DigestReport {
  /** Members found due when the run began. */
  due: number;
  /** Digests frozen into sends. */
  digests: number;
  /** Claims with nothing to say: no email, the claim moved on. */
  empty: number;
  /** Found due, but claimed by another run or no longer on the digest by their turn. */
  skipped: number;
  /** Claims that failed (logged); they stay due for the next run. */
  failed: number;
  /** Due members the budget didn't reach; they're due the next run, with a longer span. */
  left: number;
  /** The new sends' deliveries; any not delivered go with the notify cron's next run. */
  delivered: Record<Delivery, number> & { failedToRun: number };
}

/**
 * One run of the digest cron (`/api/cron/digest`, 11:00 and 12:00 UTC):
 * claims every due member's digest, then delivers the new sends, until
 * `DIGEST_BUDGET_MS` from `start`. Two runs at once take turns per member
 * (the settings row's lock) and per send (the lease). A send this run
 * doesn't deliver, or that fails, is retried by the notify cron every 5
 * minutes under the same key.
 */
export async function runDigest(
  db: Database,
  deps: NotifyDeps,
  start: number = Date.now(),
): Promise<DigestReport> {
  const deadline = start + DIGEST_BUDGET_MS;
  const cutoff = digestCutoff(await databaseNow(db));
  const due = await dueDigests(db, cutoff, DIGEST_RUN_LIMIT);
  const report: DigestReport = {
    due: due.length,
    digests: 0,
    empty: 0,
    skipped: 0,
    failed: 0,
    left: 0,
    delivered: {
      sent: 0,
      retry: 0,
      held: 0,
      unknown: 0,
      failed: 0,
      abandoned: 0,
      skipped: 0,
      failedToRun: 0,
    },
  };
  const sends: string[] = [];
  for (const [index, member] of due.entries()) {
    if (Date.now() >= deadline) {
      report.left = due.length - index;
      break;
    }
    try {
      const claim = await claimDigest(db, member, cutoff, deps);
      if (claim.kind === "send") sends.push(claim.id);
      report[claim.kind === "send" ? "digests" : claim.kind] += 1;
    } catch (error) {
      report.failed += 1;
      console.error(`squint notify: a digest claim failed (${describeError(error)})`);
    }
  }
  for (const id of sends) {
    if (Date.now() >= deadline) break;
    try {
      report.delivered[await deliver(db, id, deps)] += 1;
    } catch (error) {
      report.delivered.failedToRun += 1;
      console.error(`squint notify: a digest delivery failed (${describeError(error)})`);
    }
  }
  return report;
}
