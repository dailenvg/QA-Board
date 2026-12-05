import { emailConfigured, type EmailEnv } from "../email/resend";
import type { Queryable } from "../share/migrate";
import { notifySite } from "./notify-enabled";
import {
  ROLE_DEFAULT,
  TEAM_ROLE_DEFAULT,
  type GuestActivity,
  type MemberRef,
  type TeamActivity,
} from "./settings";

/**
 * What Account → Notifications shows a member about their own emails in one
 * workspace: each setting's choice (client activity, and mentions and
 * assignments), where the emails go, and whether this copy of Squint can
 * send them at all.
 */

/**
 * Why nothing is sent from here, whatever is chosen: `site`, a copy that
 * never sends (previews, development, local without the opt-in, D30);
 * `email`, a sending site without Resend set up.
 */
export type NotSending = "site" | "email";

export interface NotificationSettings {
  workspaceId: string;
  workspaceName: string;
  /** The member's sign-in address, where the emails go. */
  email: string;
  /** What they saved for client activity emails, or their role's default. */
  guestActivity: GuestActivity;
  /** What they saved for mention and assignment emails, or their role's default. */
  teamActivity: TeamActivity;
  notSending: NotSending | null;
}

/**
 * Why `env` never sends (see `NotSending`), or null when it does. The
 * emergency switch (`NOTIFY_EMAILS=off`) isn't a reason: it's an operator's
 * pause, not how this site is set up.
 */
export function notSendingReason(env: EmailEnv = process.env): NotSending | null {
  if (!notifySite(env)) return "site";
  return emailConfigured(env) ? null : "email";
}

/** `member`'s settings, or null when they're no longer a member. */
export async function loadNotificationSettings(
  db: Queryable,
  member: MemberRef,
  env: EmailEnv = process.env,
): Promise<NotificationSettings | null> {
  const { rows } = await db.query<{
    workspace_name: string;
    email: string;
    role: keyof typeof ROLE_DEFAULT;
    guest_activity: GuestActivity | null;
    team_activity: TeamActivity | null;
  }>(
    `SELECT workspace.name AS workspace_name, account.email, member.role, setting.guest_activity,
       setting.team_activity
     FROM memberships AS member
     JOIN workspaces AS workspace ON workspace.id = member.workspace_id
     JOIN users AS account ON account.id = member.user_id
     LEFT JOIN member_notification_settings AS setting
       ON setting.user_id = member.user_id AND setting.workspace_id = member.workspace_id
     WHERE member.user_id = $1 AND member.workspace_id = $2`,
    [member.userId, member.workspaceId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    workspaceId: member.workspaceId,
    workspaceName: row.workspace_name,
    email: row.email,
    guestActivity: row.guest_activity ?? ROLE_DEFAULT[row.role],
    teamActivity: row.team_activity ?? TEAM_ROLE_DEFAULT[row.role],
    notSending: notSendingReason(env),
  };
}
