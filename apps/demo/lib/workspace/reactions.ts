import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import { summarise, type ReactionEntry } from "../reactions/aggregate";
import {
  isReactionId,
  type ReactionActor,
  type ReactionId,
  type Reactions,
} from "../reactions/reaction-set";
import { SHARE_LIMITS } from "../share/limits";
import type { Queryable } from "../share/migrate";
import { LINK_TARGET } from "../share/postgres-store";
import type { Comment, Reply } from "../store/types";
import { personKeys } from "./mentions";
import { linkedShareId } from "./share-links";
import { toDate, toMs } from "./times";

/**
 * Comment reactions in the workspace (067): one row per member or guest per reaction on a comment
 * or a reply. Members set and unset their own here; guests' come from the project's review link,
 * copied by the mirror (`mirrorLinkReactions`) from what the link holds, never from a browser.
 * The browser only ever sees person keys and guest keys, never user ids.
 */

/** The comment, or one of its replies (`replyId`), a reaction is on. */
export interface ReactionTarget {
  projectId: string;
  commentId: string;
  /** Null: the comment itself. */
  replyId: string | null;
}

/** The name a member's reaction keeps when their account has none (W22). */
const UNNAMED_MEMBER = "Team member";

/** A comment of the workspace's projects, read with its project. */
const TARGET_JOIN =
  "comments AS comment JOIN projects AS project ON project.id = comment.project_id";

/** The workspace's live project, its comment, and the reply under that comment when there's one. */
const TARGET_WHERE = `project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL
  AND comment.id = $3
  AND ($4::text IS NULL OR EXISTS (
    SELECT 1 FROM comment_replies AS reply
    WHERE reply.project_id = comment.project_id AND reply.comment_id = comment.id
      AND reply.id = $4))`;

const targetParams = (workspaceId: string, target: ReactionTarget) => [
  workspaceId,
  target.projectId,
  target.commentId,
  target.replyId,
];

async function targetExists(
  db: Queryable,
  workspaceId: string,
  target: ReactionTarget,
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM ${TARGET_JOIN} WHERE ${TARGET_WHERE}`,
    targetParams(workspaceId, target),
  );
  return rows.length === 1;
}

const isForeignKeyViolation = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === "23503";

/**
 * Puts the member's `reaction` on the target, any comment or reply of a live project they see:
 * team-only, resolved and archived ones too. Once only: a second time keeps the first. Their name
 * as it is now is kept as the stand-in for when the account has none. False when the target
 * isn't there (or was deleted while this ran).
 */
export async function setReaction(
  db: Queryable,
  workspaceId: string,
  target: ReactionTarget,
  reaction: ReactionId,
  userId: string,
  now: number,
): Promise<boolean> {
  try {
    const { rows } = await db.query(
      `INSERT INTO comment_reactions (project_id, comment_id, reply_id, reaction, origin,
         actor_key, actor_user_id, actor_name, created_at)
       SELECT comment.project_id, comment.id, $4::text, $5, 'team', account.id::text, account.id,
         COALESCE(left(account.name, 80), $7), $8
       FROM ${TARGET_JOIN} JOIN users AS account ON account.id = $6::uuid
       WHERE ${TARGET_WHERE}
       ON CONFLICT (project_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key)
       DO NOTHING
       RETURNING 1`,
      [...targetParams(workspaceId, target), reaction, userId, UNNAMED_MEMBER, toDate(now)],
    );
    return rows.length === 1 || (await targetExists(db, workspaceId, target));
  } catch (error) {
    if (isForeignKeyViolation(error)) return false;
    throw error;
  }
}

/**
 * Takes the member's own `reaction` off the target; nothing to take off is fine. False when the
 * target isn't there.
 */
export async function unsetReaction(
  db: Queryable,
  workspaceId: string,
  target: ReactionTarget,
  reaction: ReactionId,
  userId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM comment_reactions AS reaction USING projects AS project
     WHERE project.id = reaction.project_id AND project.workspace_id = $1
       AND project.deleted_at IS NULL AND reaction.project_id = $2 AND reaction.comment_id = $3
       AND COALESCE(reaction.reply_id, '') = COALESCE($4::text, '') AND reaction.reaction = $5
       AND reaction.origin = 'team' AND reaction.actor_key = $6
     RETURNING 1`,
    [...targetParams(workspaceId, target), reaction, userId],
  );
  return rows.length > 0 || (await targetExists(db, workspaceId, target));
}

interface ReactionRow {
  project_id: string;
  comment_id: string;
  reply_id: string | null;
  reaction: string;
  origin: "team" | "client";
  /** Server-side only: a guest's key is sent, a member's id never is. */
  actor_key: string;
  actor_user_id: string | null;
  name: string;
  created_at: Date;
}

/** One target's place in the map `listReactions` answers. */
const targetKey = ({ projectId, commentId, replyId }: ReactionTarget) =>
  `${projectId}/${commentId}/${replyId ?? ""}`;

/** Who reacted, as `viewerId` sees them in `workspaceId`: by person key or guest key. */
function actorOf(
  row: ReactionRow,
  viewerId: string,
  keyOf: (userId: string) => string,
): ReactionActor {
  const member = row.origin === "team" && row.actor_user_id !== null ? row.actor_user_id : null;
  return {
    name: row.name,
    key: member ? keyOf(member) : row.actor_key,
    ...(member === viewerId ? { you: true as const } : {}),
    ...(member ? { team: true as const } : {}),
    at: toMs(row.created_at),
  };
}

/**
 * Every reaction on the workspace's live projects (archived included, trash not), by target
 * (`targetKey`), as `viewerId` sees them: a member by their name as it is now (the stored one
 * standing in once the account has none) and marked `team`, a guest by the name they reacted
 * under; each with when it went live (`at`), oldest first. A removed member's reactions stay.
 */
export async function listReactions(
  db: Queryable,
  workspaceId: string,
  viewerId: string,
): Promise<Map<string, Reactions>> {
  const { rows } = await db.query<ReactionRow>(
    `SELECT reaction.project_id, reaction.comment_id, reaction.reply_id, reaction.reaction,
       reaction.origin, reaction.actor_key, reaction.actor_user_id::text AS actor_user_id,
       COALESCE(account.name, reaction.actor_name, $2) AS name, reaction.created_at
     FROM comment_reactions AS reaction
     JOIN projects AS project ON project.id = reaction.project_id
     LEFT JOIN users AS account ON reaction.origin = 'team' AND account.id = reaction.actor_user_id
     WHERE project.workspace_id = $1 AND project.deleted_at IS NULL
     ORDER BY reaction.created_at, reaction.actor_key`,
    [workspaceId, UNNAMED_MEMBER],
  );
  const keyOf = personKeys(workspaceId);
  const byTarget = new Map<string, ReactionEntry[]>();
  for (const row of rows) {
    if (!isReactionId(row.reaction)) continue;
    const key = targetKey({
      projectId: row.project_id,
      commentId: row.comment_id,
      replyId: row.reply_id,
    });
    const entry = { reaction: row.reaction, actor: actorOf(row, viewerId, keyOf) };
    const entries = byTarget.get(key);
    if (entries) entries.push(entry);
    else byTarget.set(key, [entry]);
  }
  return new Map([...byTarget].map(([key, entries]) => [key, summarise(entries)]));
}

function withReactions<T extends Comment | Reply>(item: T, reactions: Reactions | undefined): T {
  return reactions ? { ...item, reactions } : item;
}

/** `comments` and `replies` with their reactions from `listReactions`; none, no field. */
export function attachReactions(
  byTarget: ReadonlyMap<string, Reactions>,
  { comments, replies }: { comments: Comment[]; replies: Reply[] },
): { comments: Comment[]; replies: Reply[] } {
  return {
    comments: comments.map((comment) =>
      withReactions(
        comment,
        byTarget.get(
          targetKey({ projectId: comment.projectId, commentId: comment.id, replyId: null }),
        ),
      ),
    ),
    replies: replies.map((reply) =>
      withReactions(
        reply,
        byTarget.get(
          targetKey({ projectId: reply.projectId, commentId: reply.commentId, replyId: reply.id }),
        ),
      ),
    ),
  };
}

interface LinkReactionRow {
  seq: string | number;
  comment_id: string;
  reply_id: string | null;
  removed: boolean;
  /** Its target is a workspace comment or reply (`LINK_TARGET`). */
  matched: boolean;
  /** The workspace has a comment or reply with its target's id, matched or not. */
  known: boolean;
}

/** What one mirror run does with the link rows it read, and where its watermark ends. */
interface MirrorPlan {
  live: number[];
  removed: number[];
  /** Live rows whose target the workspace has under that id, but which isn't it: skipped. */
  mismatched: LinkReactionRow[];
  /** The first live row whose target the workspace doesn't have yet. */
  held: number | null;
  through: number;
}

/**
 * Sorts the rows read after `through`, in `seq` order: live ones on a matched target are
 * copied, tombstones deleted, and live ones whose target the workspace doesn't have yet hold the
 * watermark just below the first of them (its guest comment or reply isn't saved yet). A target
 * the workspace has under that id that doesn't match is skipped, so nothing holds for good.
 */
function planMirror(rows: readonly LinkReactionRow[], through: number): MirrorPlan {
  const plan: MirrorPlan = { live: [], removed: [], mismatched: [], held: null, through };
  for (const row of rows) {
    const seq = Number(row.seq);
    if (row.removed) plan.removed.push(seq);
    else if (row.matched) plan.live.push(seq);
    else if (row.known) plan.mismatched.push(row);
    else plan.held ??= seq;
    plan.through = plan.held === null ? seq : plan.held - 1;
  }
  return plan;
}

/** The link's watermark row, made at 0 when it has none and locked; null once the link is gone. */
async function lockWatermark(tx: Queryable, shareId: string): Promise<number | null> {
  await tx.query(
    `INSERT INTO squint_share_reaction_mirror (share_id)
     SELECT id FROM squint_shares WHERE id = $1
     ON CONFLICT (share_id) DO NOTHING`,
    [shareId],
  );
  const { rows } = await tx.query<{ through: string | number }>(
    "SELECT through FROM squint_share_reaction_mirror WHERE share_id = $1 FOR UPDATE",
    [shareId],
  );
  return rows[0] ? Number(rows[0].through) : null;
}

/** The link's reaction rows after `through`, oldest first, at most a whole link's worth. */
async function rowsAfter(
  tx: Queryable,
  shareId: string,
  projectId: string,
  through: number,
): Promise<LinkReactionRow[]> {
  const { rows } = await tx.query<LinkReactionRow>(
    `SELECT shared.seq, shared.comment_id, shared.reply_id, shared.removed,
       EXISTS (
         SELECT 1 FROM ${LINK_TARGET} AS target
         WHERE target.share_id = shared.share_id AND target.comment_id = shared.comment_id
           AND target.reply_id IS NOT DISTINCT FROM shared.reply_id) AS matched,
       CASE WHEN shared.reply_id IS NULL
         THEN EXISTS (SELECT 1 FROM comments AS comment
           WHERE comment.project_id = $2 AND comment.id = shared.comment_id)
         ELSE EXISTS (SELECT 1 FROM comment_replies AS reply
           WHERE reply.project_id = $2 AND reply.id = shared.reply_id) END AS known
     FROM squint_share_reactions AS shared
     WHERE shared.share_id = $1 AND shared.seq > $3
     ORDER BY shared.seq
     LIMIT $4`,
    [shareId, projectId, through, SHARE_LIMITS.reactions],
  );
  return rows;
}

/**
 * Copies the link's live rows `seqs` onto their workspace targets as clients' reactions, matched
 * again as they're written. A re-react moves `created_at` (so `at`) forward; a rename follows.
 */
async function copyLive(tx: Queryable, shareId: string, seqs: number[]): Promise<void> {
  if (seqs.length === 0) return;
  await tx.query(
    `INSERT INTO comment_reactions (project_id, comment_id, reply_id, reaction, origin,
       actor_key, actor_name, source_share_id, created_at)
     SELECT target.project_id, shared.comment_id, shared.reply_id, shared.reaction, 'client',
       shared.actor_key, shared.actor_name, shared.share_id, shared.reacted_at
     FROM squint_share_reactions AS shared
     JOIN ${LINK_TARGET} AS target
       ON target.share_id = shared.share_id AND target.comment_id = shared.comment_id
       AND target.reply_id IS NOT DISTINCT FROM shared.reply_id
     WHERE shared.share_id = $1 AND shared.seq = ANY($2::bigint[]) AND NOT shared.removed
     ON CONFLICT (project_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key)
     DO UPDATE SET actor_name = EXCLUDED.actor_name,
       created_at = GREATEST(comment_reactions.created_at, EXCLUDED.created_at)
     WHERE comment_reactions.origin = 'client'`,
    [shareId, seqs],
  );
}

/** Deletes the workspace's copies of the link's tombstones `seqs`, matched or not. */
async function dropRemoved(
  tx: Queryable,
  shareId: string,
  projectId: string,
  seqs: number[],
): Promise<void> {
  if (seqs.length === 0) return;
  await tx.query(
    `DELETE FROM comment_reactions AS reaction USING squint_share_reactions AS shared
     WHERE shared.share_id = $1 AND shared.seq = ANY($3::bigint[]) AND shared.removed
       AND reaction.project_id = $2 AND reaction.origin = 'client'
       AND reaction.source_share_id = shared.share_id AND reaction.comment_id = shared.comment_id
       AND COALESCE(reaction.reply_id, '') = COALESCE(shared.reply_id, '')
       AND reaction.reaction = shared.reaction AND reaction.actor_key = shared.actor_key`,
    [shareId, projectId, seqs],
  );
}

function logRun(shareId: string, plan: MirrorPlan): void {
  for (const row of plan.mismatched) {
    const reply = row.reply_id ? `, reply ${row.reply_id}` : "";
    console.error(
      `squint reactions: target mismatch (share ${shareId}, comment ${row.comment_id}${reply})`,
    );
  }
  if (plan.held !== null) {
    console.warn(`squint reactions: share ${shareId} held below seq ${plan.held}`);
  }
}

/**
 * Takes the link's reactions lock until the transaction ends: an advisory lock per link, so the
 * mirror and the link's reaction writers take turns.
 */
export async function lockLinkReactions(tx: Queryable, shareId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `squint:reactions:${shareId}`,
  ]);
}

/**
 * Brings the guests' reactions on the project's review link into the workspace, from the link's
 * own rows after its server-held watermark, never from anything a browser sends: the copy the
 * cursor PATCH makes after every pull, so no bundle and no skipped or failed run can lose one.
 * One run at a time per link (`lockLinkReactions`, then the watermark row's), in one
 * transaction; copies state, not events, so runs converge. Nothing to do without a link.
 *
 * The watermark is only safe if link rows commit in `seq` order: every writer of
 * `squint_share_reactions` must hold `lockLinkReactions` from its first `nextval` until it
 * commits. The review lock isn't enough, since guests' writes take the share row FOR SHARE and
 * can interleave.
 */
export async function mirrorLinkReactions(
  db: Database,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  const shareId = await linkedShareId(db, workspaceId, projectId);
  if (!shareId) return;
  await db.transaction(async (tx) => {
    await lockLinkReactions(tx, shareId);
    const through = await lockWatermark(tx, shareId);
    if (through === null) return;
    const rows = await rowsAfter(tx, shareId, projectId, through);
    if (rows.length === 0) return;
    const plan = planMirror(rows, through);
    await copyLive(tx, shareId, plan.live);
    await dropRemoved(tx, shareId, projectId, plan.removed);
    await tx.query("UPDATE squint_share_reaction_mirror SET through = $2 WHERE share_id = $1", [
      shareId,
      plan.through,
    ]);
    logRun(shareId, plan);
  });
}

/**
 * `mirrorLinkReactions` after the cursor PATCH stored the pull position: a failure is logged and
 * never fails the PATCH. The watermark didn't move, so the next PATCH copies the same rows.
 */
export async function mirrorAfterSync(
  db: Database,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  try {
    await mirrorLinkReactions(db, workspaceId, projectId);
  } catch (error) {
    console.error(
      `squint reactions: mirror failed (project ${projectId}, ${describeError(error)})`,
    );
  }
}
