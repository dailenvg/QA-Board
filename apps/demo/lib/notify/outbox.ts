import type { Queryable } from "../share/migrate";

/**
 * The outbox of client activity emails (061 `guest_notifications`): one row
 * per client comment, reply or sign-off on a workspace's link, written by the
 * same statement or transaction that makes the item visible, so the item and
 * its row commit together and a flush lost after the response loses nothing
 * (the notify cron finds the row). Only a client's row becoming visible
 * enqueues; a retried post is absorbed by the UNIQUE. While `notifyEnabled`
 * is false the statement's `$notify` is false and it inserts nothing.
 */

/** What an outbox row is about. */
export type GuestItemKind = "comment" | "reply" | "sign-off";

/**
 * A CTE body enqueuing each row of `source` (a CTE with `share_id`, `id` and
 * `origin`, and `pending` for comments) that a client wrote and that's
 * visible, when `notify` (a boolean parameter, such as `$9`) is true: only on
 * a workspace's link with a project, which every attached link has.
 */
export function enqueueFrom(source: string, kind: GuestItemKind, notify: string): string {
  const visible = kind === "comment" ? `AND NOT ${source}.pending` : "";
  return `INSERT INTO guest_notifications (workspace_id, project_id, share_id, kind, item_id)
    SELECT share.workspace_id, share.project_id, share.id, '${kind}', ${source}.id
    FROM ${source} JOIN squint_shares AS share ON share.id = ${source}.share_id
    WHERE ${notify}::boolean AND ${source}.origin = 'client' ${visible}
      AND share.workspace_id IS NOT NULL AND share.project_id IS NOT NULL
    ON CONFLICT DO NOTHING`;
}

/** Enqueues a sign-off inside its transaction `tx`, when `notify`. */
export async function enqueueSignOff(
  tx: Queryable,
  item: { workspaceId: string; projectId: string; shareId: string; signOffId: string },
  notify: boolean,
): Promise<void> {
  if (!notify) return;
  await tx.query(
    `INSERT INTO guest_notifications (workspace_id, project_id, share_id, kind, item_id)
     VALUES ($1, $2, $3, 'sign-off', $4) ON CONFLICT DO NOTHING`,
    [item.workspaceId, item.projectId, item.shareId, item.signOffId],
  );
}
