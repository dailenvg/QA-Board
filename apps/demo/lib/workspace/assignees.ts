import type { Queryable } from "../share/migrate";
import { activeMembersByKey } from "./members/people";

/**
 * Assignees (063, D27-D29): the one member a comment is assigned to, stored as a user id in
 * `comments.assignee_id` and sent to the browser only as a person key, while they're an active
 * member of the comment's workspace. Never on a review link, never to a guest.
 */

/**
 * What a read selects as `assignee_user_id`: the comment's assignee while they're an active member
 * of its workspace (not removed, account not leaving); else null, and the comment reads unassigned.
 * That's what hides a purged account's assignments: the purge scrubs the user row and drops its
 * memberships but keeps the row, so `assignee_id` still names it (063's ON DELETE SET NULL only
 * covers a user row deleted by hand).
 */
export const commentAssigneeId = (alias: string) => `(
    SELECT member.user_id::text FROM memberships AS member
    JOIN projects AS home ON home.workspace_id = member.workspace_id
    JOIN users AS assigned ON assigned.id = member.user_id AND assigned.deleted_at IS NULL
    WHERE home.id = ${alias}.project_id AND member.user_id = ${alias}.assignee_id
  ) AS assignee_user_id`;

/** The assignee's key (`assignee_user_id`), or nothing for none, as the wire's optional field. */
export function assigneeField(
  userId: string | null,
  keyOf: (userId: string) => string,
): { assignee?: string } {
  return userId ? { assignee: keyOf(userId) } : {};
}

/**
 * The user id of the active member of `workspaceId` whose person key is `key`; null when no
 * active member has it (removed, leaving, another workspace's, made up). Run after
 * `lockMembersShared`, so the answer holds until the write commits.
 */
export async function assigneeOf(
  tx: Queryable,
  workspaceId: string,
  key: string,
): Promise<string | null> {
  return (await activeMembersByKey(tx, workspaceId)).get(key) ?? null;
}

/**
 * Clears `userId`'s assignments on every project of `workspaceId` (trashed ones too), as their
 * removal from it does (D29): step L6 of the members lock order, last in the removal's transaction.
 * Their assignments in other workspaces stay.
 */
export async function clearAssignments(
  tx: Queryable,
  workspaceId: string,
  userId: string,
): Promise<void> {
  await tx.query(
    `UPDATE comments SET assignee_id = NULL
     WHERE assignee_id = $2
       AND project_id IN (SELECT id FROM projects WHERE workspace_id = $1)`,
    [workspaceId, userId],
  );
}
