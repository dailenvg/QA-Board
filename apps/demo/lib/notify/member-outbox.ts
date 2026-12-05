import type { Queryable } from "../share/migrate";

/**
 * The team outbox (064 `member_notifications`): one row per member to email
 * about a mention or an assignment, written in the transaction of the write
 * that causes it, so the two commit together and a flush lost after the
 * response loses nothing (the notify cron finds the row). Only what's new
 * queues (D34): mentions the write added, never the actor's own, never on an
 * Undo bringing something back; an assignment to someone else. A repeat
 * before the flush is absorbed by the unique index. Nothing at all while
 * `notify` (`notifyEnabled`) is false. A mention in a team-only comment
 * queues too (D24): its recipient is on the team.
 */

/** What a row is about. */
export type MemberItemKind = "mention" | "assigned";

/** The comment, or one of its replies, a row points at, and who caused it. */
export interface MemberItem {
  workspaceId: string;
  projectId: string;
  commentId: string;
  /** A mention in a reply's words; null for the comment's own. */
  replyId: string | null;
  actorUserId: string;
}

/**
 * Queues a `kind` row for each of `userIds` but the actor, inside the
 * causing write's transaction `tx`, when `notify`. The recipients must be
 * members (the foreign key): callers pass those the write just checked under
 * the members lock.
 */
export async function enqueueMemberItems(
  tx: Queryable,
  kind: MemberItemKind,
  item: MemberItem,
  userIds: readonly string[],
  notify: boolean,
): Promise<void> {
  const recipients = userIds.filter((userId) => userId !== item.actorUserId);
  if (!notify || recipients.length === 0) return;
  await tx.query(
    `INSERT INTO member_notifications
       (workspace_id, project_id, user_id, kind, comment_id, reply_id, actor_user_id)
     SELECT $1, $2, recipient, $3, $4, $5, $6 FROM unnest($7::uuid[]) AS recipient
     ON CONFLICT (user_id, kind, project_id, comment_id, COALESCE(reply_id, ''))
       WHERE claimed_at IS NULL
     DO NOTHING`,
    [
      item.workspaceId,
      item.projectId,
      kind,
      item.commentId,
      item.replyId,
      item.actorUserId,
      recipients,
    ],
  );
}
