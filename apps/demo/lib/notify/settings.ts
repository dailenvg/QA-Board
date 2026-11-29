import { openWorkspace, type MembershipRole } from "../auth/memberships";
import type { Queryable } from "../share/migrate";

/**
 * Who gets client activity emails, from each membership's setting (060): a
 * missing row means the role's default, "As they come" for the owner and Off
 * for a member, who may opt in.
 */

/** A member's choice: no emails, each as it comes (batched per project), or a daily digest. */
export type GuestActivity = "off" | "immediate" | "daily";

export const ROLE_DEFAULT: Readonly<Record<MembershipRole, GuestActivity>> = {
  owner: "immediate",
  member: "off",
};

/** Someone to email, by their account and its sign-in address. */
export interface Recipient {
  userId: string;
  email: string;
}

/**
 * The members of the workspace whose setting (or role default) is `choice`,
 * owner first, then by address: only accounts not deleted, and none at all
 * while the workspace is archived, waiting to be deleted or suspended.
 */
export async function recipientsFor(
  db: Queryable,
  workspaceId: string,
  choice: GuestActivity,
): Promise<Recipient[]> {
  const { rows } = await db.query<{ user_id: string; email: string }>(
    `SELECT member.user_id, account.email
     FROM memberships AS member
     JOIN users AS account ON account.id = member.user_id AND account.deleted_at IS NULL
     JOIN workspaces AS workspace ON workspace.id = member.workspace_id
     LEFT JOIN member_notification_settings AS setting
       ON setting.user_id = member.user_id AND setting.workspace_id = member.workspace_id
     WHERE member.workspace_id = $1 AND ${openWorkspace("workspace")}
       AND COALESCE(setting.guest_activity,
         CASE member.role WHEN 'owner' THEN $3 ELSE $4 END) = $2
     ORDER BY member.role = 'owner' DESC, account.email`,
    [workspaceId, choice, ROLE_DEFAULT.owner, ROLE_DEFAULT.member],
  );
  return rows.map((row) => ({ userId: row.user_id, email: row.email }));
}
