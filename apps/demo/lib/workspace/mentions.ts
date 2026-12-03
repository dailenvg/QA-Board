import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { lockMembersShared } from "./members/locks";
import { personKey } from "./members/person-key";

/**
 * Mentions (062, D21-D26): the members a comment's or a reply's words mention, stored as user
 * ids in `comment_mentions` and sent to the browser only as person keys (`person-key.ts`). The
 * browser sends the whole set with a write that carries it; the server keeps the keys of active
 * members other than the author, the first `MENTION_CAP` of them, and replaces the item's set in
 * the write's transaction. A write without a set leaves the stored one as it is.
 */

/** The most members one comment or reply mentions; past it, mentions stay plain words (W24). */
export const MENTION_CAP = 20;

/** The comment, or one of its replies (`replyId`), whose mentions these are. */
export interface MentionTarget {
  projectId: string;
  commentId: string;
  /** Null: the comment's own words. */
  replyId: string | null;
}

/**
 * Each user's person key in `workspaceId`, worked out once per read: a key is an HMAC, and a
 * workspace's mentions are many and of few people.
 */
export function personKeys(workspaceId: string): (userId: string) => string {
  const known = new Map<string, string>();
  return (userId) => {
    const cached = known.get(userId);
    if (cached) return cached;
    const key = personKey(workspaceId, userId);
    known.set(userId, key);
    return key;
  };
}

/**
 * What a read selects as `mention_ids`: the item's mentioned members, oldest mention first, while
 * they're active members of its workspace (D25: a removed member's mention reads as words).
 */
const mentionIds = (project: string, comment: string, reply: string) => `ARRAY(
    SELECT mention.user_id::text FROM comment_mentions AS mention
    JOIN projects AS home ON home.id = mention.project_id
    JOIN memberships AS member
      ON member.workspace_id = home.workspace_id AND member.user_id = mention.user_id
    JOIN users AS mentioned ON mentioned.id = mention.user_id AND mentioned.deleted_at IS NULL
    WHERE mention.project_id = ${project} AND mention.comment_id = ${comment} AND ${reply}
    ORDER BY mention.created_at, mention.user_id) AS mention_ids`;

/** `mention_ids` for the comment read as `alias`: its own words' mentions. */
export const commentMentionIds = (alias: string) =>
  mentionIds(`${alias}.project_id`, `${alias}.id`, "mention.reply_id IS NULL");

/** `mention_ids` for the reply read as `alias`. */
export const replyMentionIds = (alias: string) =>
  mentionIds(`${alias}.project_id`, `${alias}.comment_id`, `mention.reply_id = ${alias}.id`);

/** The keys of `ids` (`mention_ids`), or nothing for none, as the wire's optional field. */
export function mentionsField(
  ids: readonly string[],
  keyOf: (userId: string) => string,
): { mentions?: string[] } {
  return ids.length ? { mentions: ids.map(keyOf) } : {};
}

/** `item` with `keys` as its mentions, or without the field for none, as a read gives it. */
export function withMentions<T extends { mentions?: string[] }>(item: T, keys: string[]): T {
  const { mentions: _before, ...rest } = item;
  return (keys.length ? { ...rest, mentions: keys } : rest) as T;
}

/**
 * The members `keys` name: active members of the workspace other than `actorId`, each once, in
 * the order sent, at most `MENTION_CAP`. Unknown keys are dropped. One HMAC per member.
 */
async function mentionedMembers(
  tx: Queryable,
  workspaceId: string,
  keys: readonly string[],
  actorId: string,
): Promise<Array<{ key: string; userId: string }>> {
  const { rows } = await tx.query<{ user_id: string }>(
    `SELECT member.user_id FROM memberships AS member
     JOIN users AS u ON u.id = member.user_id AND u.deleted_at IS NULL
     WHERE member.workspace_id = $1`,
    [workspaceId],
  );
  const byKey = new Map(rows.map((row) => [personKey(workspaceId, row.user_id), row.user_id]));
  const chosen: Array<{ key: string; userId: string }> = [];
  for (const key of new Set(keys)) {
    const userId = byKey.get(key);
    if (userId && userId !== actorId) chosen.push({ key, userId });
    if (chosen.length === MENTION_CAP) break;
  }
  return chosen;
}

/**
 * Replaces the item's mentions with the members `keys` name (`mentionedMembers`), and answers
 * the stored set's keys. Run inside the write's transaction, after `lockMembersShared` and the
 * write that locked the item's row. Mentions that stay keep their row (and when they were made);
 * only those left out go, and only new ones are added.
 */
export async function replaceMentions(
  tx: Queryable,
  workspaceId: string,
  target: MentionTarget,
  keys: readonly string[],
  actorId: string,
): Promise<string[]> {
  const members = await mentionedMembers(tx, workspaceId, keys, actorId);
  const userIds = members.map((member) => member.userId);
  const item = [target.projectId, target.commentId, target.replyId];
  await tx.query(
    `DELETE FROM comment_mentions
     WHERE project_id = $1 AND comment_id = $2 AND reply_id IS NOT DISTINCT FROM $3
       AND NOT (user_id = ANY($4::uuid[]))`,
    [...item, userIds],
  );
  if (userIds.length) {
    await tx.query(
      `INSERT INTO comment_mentions (project_id, comment_id, reply_id, user_id)
       SELECT $1, $2, $3, mentioned FROM unnest($4::uuid[]) AS mentioned
       ON CONFLICT (project_id, comment_id, COALESCE(reply_id, ''), user_id) DO NOTHING`,
      [...item, userIds],
    );
  }
  return members.map((member) => member.key);
}

/**
 * Runs a write that carries a mention set as one transaction, under the workspace's members lock
 * taken shared first (§6's "Mention write" order: L1 shared, then the item's row, then
 * `comment_mentions`), so a member removed meanwhile is either still in, or already gone and left
 * out. Writes without a set never come here: they take no members lock.
 */
export function withMentionLock<T>(
  db: Database,
  workspaceId: string,
  write: (tx: Queryable) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await lockMembersShared(tx, workspaceId);
    return write(tx);
  });
}
