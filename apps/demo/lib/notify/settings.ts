import { openWorkspace, type MembershipRole } from "../auth/memberships";
import type { Queryable } from "../share/migrate";
import { lockMembers } from "../workspace/members/locks";
import type { TeamChoice } from "./choices";
import { dropFromUntriedSends } from "./drop-recipient";
import { CLIENT_KINDS, TEAM_KINDS } from "./send-kinds";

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

/** A member's choice of mention and assignment emails (D31): none, or each as it comes. */
export type TeamActivity = TeamChoice;

/** Every role starts on As they come (D31). */
export const TEAM_ROLE_DEFAULT: Readonly<Record<MembershipRole, TeamActivity>> = {
  owner: "immediate",
  member: "immediate",
};

/** Someone to email, by their account and its sign-in address. */
export interface Recipient {
  userId: string;
  email: string;
}

/**
 * The members of the workspace whose setting (or role default) is `choice`,
 * owner first, then by address: only accounts not deleted, and none at all
 * while the workspace is archived, waiting to be deleted or suspended. With
 * `only`, just that account, when it qualifies.
 */
export async function recipientsFor(
  db: Queryable,
  workspaceId: string,
  choice: GuestActivity,
  only: string | null = null,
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
       AND ($5::uuid IS NULL OR member.user_id = $5::uuid)
     ORDER BY member.role = 'owner' DESC, account.email`,
    [workspaceId, choice, ROLE_DEFAULT.owner, ROLE_DEFAULT.member, only],
  );
  return rows.map((row) => ({ userId: row.user_id, email: row.email }));
}

/**
 * `userId` as the recipient of their mention and assignment emails in
 * `workspaceId`: while they're a member set to As they come (saved, or the
 * role's default), their account isn't deleted and the workspace is open
 * (not archived, waiting to be deleted or suspended); null otherwise.
 */
export async function teamRecipient(
  db: Queryable,
  workspaceId: string,
  userId: string,
): Promise<Recipient | null> {
  const { rows } = await db.query<{ email: string }>(
    `SELECT account.email
     FROM memberships AS member
     JOIN users AS account ON account.id = member.user_id AND account.deleted_at IS NULL
     JOIN workspaces AS workspace ON workspace.id = member.workspace_id
     LEFT JOIN member_notification_settings AS setting
       ON setting.user_id = member.user_id AND setting.workspace_id = member.workspace_id
     WHERE member.workspace_id = $1 AND member.user_id = $2 AND ${openWorkspace("workspace")}
       AND COALESCE(setting.team_activity,
         CASE member.role WHEN 'owner' THEN $3 ELSE $4 END) = 'immediate'`,
    [workspaceId, userId, TEAM_ROLE_DEFAULT.owner, TEAM_ROLE_DEFAULT.member],
  );
  const row = rows[0];
  return row ? { userId, email: row.email } : null;
}

/** One member of one workspace. */
export interface MemberRef {
  userId: string;
  workspaceId: string;
}

/**
 * Saves `member`'s choice, in the caller's transaction, and takes them out of
 * untried sends it no longer covers (D44): batches and digests on Off, the
 * batches on the daily digest, and never their team emails (B2). A new row
 * holds only this setting: the team one stays null, its role's default. A switch to the daily digest from another choice starts
 * its span now (D48), so what already came as it came (or was cut from a
 * batch here) never shows up again; daily to daily changes nothing. Plain
 * now(), without the digest's `SETTLE`: a switch less than that before 7:00
 * New York time waits for the next morning. Takes the workspace's members lock first (L1), as removals
 * do, so a flush reading recipients (`lockMembersShared`) either sees the new
 * choice or has frozen its sends before the prune looks. Saved only while they're a member; answers whether it
 * was. The sends are pruned either way, so an unsubscribe from a membership
 * that has since ended still leaves nothing queued for them.
 */
export async function saveGuestActivity(
  tx: Queryable,
  member: MemberRef,
  choice: GuestActivity,
): Promise<boolean> {
  await lockMembers(tx, member.workspaceId);
  const { rows } = await tx.query(
    `INSERT INTO member_notification_settings
       (user_id, workspace_id, guest_activity, digest_sent_through)
     SELECT user_id, workspace_id, $3::text, CASE WHEN $3::text = 'daily' THEN now() END
     FROM memberships WHERE user_id = $1 AND workspace_id = $2
     ON CONFLICT (user_id, workspace_id) DO UPDATE SET
       guest_activity = EXCLUDED.guest_activity,
       digest_sent_through = CASE
         WHEN EXCLUDED.guest_activity = 'daily'
           AND member_notification_settings.guest_activity IS DISTINCT FROM 'daily'
           THEN now()
         ELSE member_notification_settings.digest_sent_through
       END,
       updated_at = now()
     RETURNING 1`,
    [member.userId, member.workspaceId, choice],
  );
  if (choice !== "immediate") {
    const kinds = choice === "daily" ? (["batch"] as const) : CLIENT_KINDS;
    await dropFromUntriedSends(tx, { ...member, kinds });
  }
  return rows.length > 0;
}

/**
 * Saves `member`'s choice of mention and assignment emails, in the caller's
 * transaction, as `saveGuestActivity` saves theirs: the workspace's members
 * lock first (L1), so a flush reading them (`lockMembersShared`) sees the
 * new choice or has frozen its send before the prune looks. A new row holds
 * only this setting: client activity stays null, its role's default, so a
 * later role change still moves it. Off takes them out of untried team
 * sends, and only those (B2). Saved only while they're a member; answers
 * whether it was. The sends are pruned either way.
 */
export async function saveTeamActivity(
  tx: Queryable,
  member: MemberRef,
  choice: TeamActivity,
): Promise<boolean> {
  await lockMembers(tx, member.workspaceId);
  const { rows } = await tx.query(
    `INSERT INTO member_notification_settings (user_id, workspace_id, team_activity)
     SELECT user_id, workspace_id, $3::text
     FROM memberships WHERE user_id = $1 AND workspace_id = $2
     ON CONFLICT (user_id, workspace_id) DO UPDATE SET
       team_activity = EXCLUDED.team_activity,
       updated_at = now()
     RETURNING 1`,
    [member.userId, member.workspaceId, choice],
  );
  if (choice === "off") await dropFromUntriedSends(tx, { ...member, kinds: TEAM_KINDS });
  return rows.length > 0;
}
