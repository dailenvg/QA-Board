import { workspaceIconUrl } from "../account/public-icon";
import { authOrigin } from "../auth/auth-url";
import { projectCommentHref } from "../comment-link";
import { workspaceFromHeader } from "../email/from-header";
import { ACCOUNT_NOTIFICATIONS_HREF, OVERVIEW_HREF, projectHref } from "../routes";
import { brandColor } from "../share/brand";
import type { Queryable } from "../share/migrate";
import { pinTag } from "../store/pin-numbers";
import type { CommentPriority } from "../store/types";
import type { MemberItemKind } from "./member-outbox";
import type { NotifyDeps } from "./notify-deps";
import type { TeamItem, TeamMessage } from "./team-email";
import { memberName } from "./team-email-copy";

/**
 * What a member's team email says, read from the workspace's own rows as
 * they are at the flush, in the order the items were queued. An item is
 * left out when it no longer stands (§4.4): its comment or reply is gone,
 * its project is trashed or archived, the mention was edited out, the
 * comment was assigned to someone else, or the account that caused it no
 * longer exists. Comments are numbered as the team sees them (`pinNumbers`):
 * clients' sequence and the team-only one apart, by creation.
 */

interface ItemRow {
  kind: MemberItemKind;
  project_id: string;
  project: string;
  comment_id: string;
  in_reply: boolean;
  number: string | number;
  team_only: boolean;
  priority: CommentPriority | null;
  body: string;
  actor_name: string | null;
  actor_email: string;
}

/** The claimed rows `ids` of `userId` that still stand, with what their email shows. */
const STANDING_ITEMS = `WITH numbered AS (
    SELECT comment.project_id, comment.id, comment.body, comment.priority, comment.team_only,
      comment.assignee_id,
      row_number() OVER (
        PARTITION BY comment.project_id, comment.team_only ORDER BY comment.created_at, comment.id
      ) AS number
    FROM comments AS comment
    WHERE comment.project_id IN (
      SELECT project_id FROM member_notifications WHERE id = ANY($3::bigint[]))
  )
  SELECT item.kind, item.project_id, project.name AS project, item.comment_id,
    item.reply_id IS NOT NULL AS in_reply, comment.number, comment.team_only, comment.priority,
    COALESCE(reply.body, comment.body) AS body,
    NULLIF(btrim(actor.name), '') AS actor_name, actor.email AS actor_email
  FROM member_notifications AS item
  JOIN projects AS project ON project.workspace_id = item.workspace_id
    AND project.id = item.project_id
    AND project.deleted_at IS NULL AND project.archived_at IS NULL
  JOIN numbered AS comment ON comment.project_id = item.project_id AND comment.id = item.comment_id
  JOIN users AS actor ON actor.id = item.actor_user_id
  LEFT JOIN comment_replies AS reply ON reply.project_id = item.project_id
    AND reply.comment_id = item.comment_id AND reply.id = item.reply_id
  WHERE item.workspace_id = $1 AND item.user_id = $2 AND item.id = ANY($3::bigint[])
    AND (item.reply_id IS NULL OR reply.id IS NOT NULL)
    AND CASE item.kind
      WHEN 'mention' THEN EXISTS (
        SELECT 1 FROM comment_mentions AS mention
        WHERE mention.project_id = item.project_id AND mention.comment_id = item.comment_id
          AND mention.reply_id IS NOT DISTINCT FROM item.reply_id AND mention.user_id = item.user_id)
      ELSE comment.assignee_id IS NOT DISTINCT FROM item.user_id
    END
  ORDER BY item.id`;

interface ContextRow {
  workspace: string;
  from_email_name: string | null;
  brand_color: string | null;
}

function toItem(row: ItemRow, origin: URL): TeamItem {
  const absolute = (path: string) => new URL(path, origin).toString();
  return {
    kind: row.kind,
    projectId: row.project_id,
    project: row.project,
    projectHref: absolute(projectHref(row.project_id)),
    label: pinTag(Number(row.number), row.team_only),
    teamOnly: row.team_only,
    priority: row.priority,
    inReply: row.in_reply,
    actor: memberName(row.actor_name ?? "", row.actor_email),
    body: row.body,
    href: absolute(projectCommentHref(row.project_id, row.comment_id)),
  };
}

/**
 * The email for `userId`'s claimed rows `ids` in `workspaceId`, and the From
 * it goes from (the workspace's sender, `from-header.ts`); null when none of
 * them still stands, or the workspace is gone.
 */
export async function loadTeamMessage(
  tx: Queryable,
  workspaceId: string,
  userId: string,
  ids: readonly string[],
  deps: Pick<NotifyDeps, "env">,
): Promise<{ message: TeamMessage; from: string | null } | null> {
  const { rows: items } = await tx.query<ItemRow>(STANDING_ITEMS, [workspaceId, userId, ids]);
  if (items.length === 0) return null;
  const { rows } = await tx.query<ContextRow>(
    "SELECT name AS workspace, from_email_name, brand_color FROM workspaces WHERE id = $1",
    [workspaceId],
  );
  const found = rows[0];
  if (!found) return null;
  const origin = authOrigin(deps.env);
  const message: TeamMessage = {
    workspace: found.workspace,
    overviewHref: new URL(OVERVIEW_HREF, origin).toString(),
    settingsHref: new URL(ACCOUNT_NOTIFICATIONS_HREF, origin).toString(),
    brand: {
      iconUrl: await workspaceIconUrl(tx, workspaceId, deps.env),
      color: brandColor(found.brand_color),
    },
    items: items.map((row) => toItem(row, origin)),
  };
  const names = { fromEmailName: found.from_email_name, workspaceName: found.workspace };
  return { message, from: workspaceFromHeader(names, deps.env.EMAIL_FROM) };
}
