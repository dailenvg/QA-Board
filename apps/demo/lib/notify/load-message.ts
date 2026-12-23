import { workspaceIconUrl } from "../account/public-icon";
import { authOrigin } from "../auth/auth-url";
import { projectCommentHref } from "../comment-link";
import { workspaceFromHeader } from "../email/from-header";
import { ACCOUNT_NOTIFICATIONS_HREF, projectHref } from "../routes";
import { brandColor } from "../share/brand";
import type { Queryable } from "../share/migrate";
import type { SharedComment, SharedReply, SharedSource } from "../share/types";
import { normaliseRoute } from "../live/comment-live";
import { BREAKPOINT_LABEL, breakpointOf } from "../store/breakpoints";
import { cropPath } from "./crop-url";
import type { NotifyItem, NotifyMessage, NotifySignOff } from "./email";
import { LIVE_PAGE, livePlace, pageName, SNAPSHOT_UNAVAILABLE } from "./email-copy";
import type { NotifyDeps } from "./notify-deps";
import type { GuestItemKind } from "./outbox";

/**
 * What a flush's email says, read from the link's own rows (the team may not
 * have pulled them yet): each claimed item as it is now, in the order they
 * became visible. An item deleted since it was posted is skipped. Comments
 * are numbered as clients see them: the link's visible comments, team and
 * client alike, by `data.createdAt` (ties by the order the link holds them).
 */

/** An outbox row to render. */
export interface OutboxItem {
  share_id: string;
  kind: GuestItemKind;
  item_id: string;
}

interface CommentRow {
  id: string;
  data: SharedComment;
  origin: string;
  number: string | number;
}

interface ReplyRow {
  id: string;
  comment_id: string;
  data: SharedReply;
}

interface SignOffRow {
  id: string;
  signer_name: string;
  note: string | null;
  comment_count: number | string;
  open_count: number | string;
}

/** One link's rows for its items, by id. */
interface LinkRows {
  source: SharedSource | null;
  comments: Map<string, CommentRow>;
  replies: Map<string, ReplyRow>;
  widths: Map<string, number>;
}

const idsOf = (items: readonly OutboxItem[], kind: GuestItemKind) =>
  items.filter((item) => item.kind === kind).map((item) => item.item_id);

async function linkRows(tx: Queryable, shareId: string, items: readonly OutboxItem[]) {
  const { rows: replies } = await tx.query<ReplyRow>(
    `SELECT id, comment_id, data FROM squint_share_replies
     WHERE share_id = $1 AND id = ANY($2) AND origin = 'client'`,
    [shareId, idsOf(items, "reply")],
  );
  const commentIds = [...idsOf(items, "comment"), ...replies.map((reply) => reply.comment_id)];
  const { rows: comments } = await tx.query<CommentRow>(
    `WITH numbered AS (
       SELECT id, data, origin,
         row_number() OVER (ORDER BY (data->>'createdAt')::bigint, seq) AS number
       FROM squint_share_comments WHERE share_id = $1 AND NOT pending
     )
     SELECT id, data, origin, number FROM numbered WHERE id = ANY($2)`,
    [shareId, commentIds],
  );
  const snapshotIds = comments.flatMap((row) => (row.data.snapshotId ? [row.data.snapshotId] : []));
  const { rows: snapshots } = await tx.query<{ id: string; width: number | string }>(
    `SELECT id, data->>'width' AS width FROM squint_share_snapshots
     WHERE share_id = $1 AND id = ANY($2) AND NOT pending`,
    [shareId, snapshotIds],
  );
  const { rows: shares } = await tx.query<{ project: { source?: SharedSource } }>(
    "SELECT project FROM squint_shares WHERE id = $1",
    [shareId],
  );
  return {
    source: shares[0]?.project.source ?? null,
    comments: new Map(comments.map((row) => [row.id, row])),
    replies: new Map(replies.map((row) => [row.id, row])),
    widths: new Map(snapshots.map((row) => [row.id, Number(row.width)])),
  } satisfies LinkRows;
}

/**
 * Where the comment sits, as the viewer names it: on the live site, its
 * breakpoint and page (W34, D47); else its snapshot's breakpoint, or its page
 * among several. A website's comment with none of these was placed on the
 * live page, before snapshots, and one whose snapshot is gone says so, as the
 * viewer's placement chip does (`placementOf`, `PlacementChip`).
 */
export function placeOf(
  comment: SharedComment,
  rows: Pick<LinkRows, "source" | "widths">,
): string | null {
  if (comment.live) {
    const { breakpoint, route } = comment.live;
    return livePlace(BREAKPOINT_LABEL[breakpoint], normaliseRoute(route));
  }
  const width = comment.snapshotId ? rows.widths.get(comment.snapshotId) : undefined;
  if (width !== undefined) return BREAKPOINT_LABEL[breakpointOf(width)];
  if (rows.source?.kind !== "pages") return comment.snapshotId ? SNAPSHOT_UNAVAILABLE : LIVE_PAGE;
  const { pages } = rows.source;
  const index = pages.findIndex((page) => page.id === comment.pageId);
  return index >= 0 && pages.length > 1 ? pageName(index + 1) : null;
}

interface ItemContext {
  shareId: string;
  projectId: string;
  origin: URL;
  deps: NotifyDeps;
}

function commentFields(
  row: CommentRow,
  rows: LinkRows,
  context: ItemContext,
): Omit<NotifyItem, "kind" | "name" | "body" | "parentBody"> {
  const comment = row.data;
  const crop = comment.crop
    ? cropPath(
        { shareId: context.shareId, commentId: comment.id },
        context.deps.now(),
        context.deps.env.AUTH_SECRET,
      )
    : null;
  return {
    number: Number(row.number),
    priority: comment.priority ?? null,
    place: placeOf(comment, rows),
    href: new URL(projectCommentHref(context.projectId, comment.id), context.origin).toString(),
    cropUrl: crop && new URL(crop, context.origin).toString(),
  };
}

function toItem(item: OutboxItem, rows: LinkRows, context: ItemContext): NotifyItem | null {
  if (item.kind === "comment") {
    const row = rows.comments.get(item.item_id);
    if (row?.origin !== "client") return null;
    const { author: name, body } = row.data;
    return { kind: "comment", ...commentFields(row, rows, context), name, body, parentBody: null };
  }
  const reply = rows.replies.get(item.item_id);
  const parent = reply && rows.comments.get(reply.comment_id);
  if (!reply || !parent) return null;
  return {
    kind: "reply",
    ...commentFields(parent, rows, context),
    priority: null,
    place: null,
    name: reply.data.author,
    body: reply.data.body,
    parentBody: parent.data.body,
  };
}

/** The latest sign-off among `items`, when one is still there. */
async function signOffOf(tx: Queryable, items: readonly OutboxItem[]) {
  const ids = idsOf(items, "sign-off");
  if (ids.length === 0) return null;
  const { rows } = await tx.query<SignOffRow>(
    `SELECT id::text AS id, signer_name, note, comment_count, open_count FROM review_signoffs
     WHERE id::text = ANY($1) ORDER BY signed_at DESC LIMIT 1`,
    [ids],
  );
  const row = rows[0];
  return row
    ? ({
        name: row.signer_name,
        note: row.note,
        commentCount: Number(row.comment_count),
        openCount: Number(row.open_count),
      } satisfies NotifySignOff)
    : null;
}

interface ContextRow {
  workspace: string;
  from_email_name: string | null;
  brand_color: string | null;
  project: string;
}

/** What every email about a project shares: names, links and brand; the From it goes from. */
export interface ProjectContext {
  message: Omit<NotifyMessage, "items" | "signOff">;
  from: string | null;
}

/** `projectId`'s context in the workspace; null when the project is gone. */
export async function projectContext(
  tx: Queryable,
  workspaceId: string,
  projectId: string,
  deps: NotifyDeps,
): Promise<ProjectContext | null> {
  const { rows } = await tx.query<ContextRow>(
    `SELECT workspace.name AS workspace, workspace.from_email_name, workspace.brand_color,
       project.name AS project
     FROM workspaces AS workspace
     JOIN projects AS project ON project.workspace_id = workspace.id AND project.id = $2
     WHERE workspace.id = $1`,
    [workspaceId, projectId],
  );
  const found = rows[0];
  if (!found) return null;
  const origin = authOrigin(deps.env);
  const absolute = (path: string) => new URL(path, origin).toString();
  const names = { fromEmailName: found.from_email_name, workspaceName: found.workspace };
  return {
    message: {
      workspace: found.workspace,
      project: found.project,
      projectHref: absolute(projectHref(projectId)),
      settingsHref: absolute(ACCOUNT_NOTIFICATIONS_HREF),
      brand: {
        iconUrl: await workspaceIconUrl(tx, workspaceId, deps.env),
        color: brandColor(found.brand_color),
      },
    },
    from: workspaceFromHeader(names, deps.env.EMAIL_FROM),
  };
}

/**
 * The email for a project's claimed `items`, and the From it goes from (the
 * workspace's sender, `from-header.ts`); null when nothing in it is left to
 * say, or the project is gone.
 */
export async function loadMessage(
  tx: Queryable,
  workspaceId: string,
  projectId: string,
  items: readonly OutboxItem[],
  deps: NotifyDeps,
): Promise<{ message: NotifyMessage; from: string | null } | null> {
  const context = await projectContext(tx, workspaceId, projectId, deps);
  if (!context) return null;
  const origin = authOrigin(deps.env);
  const shown: NotifyItem[] = [];
  for (const shareId of new Set(items.map((item) => item.share_id))) {
    const ofShare = items.filter((item) => item.share_id === shareId);
    const link = await linkRows(tx, shareId, ofShare);
    const itemContext = { shareId, projectId, origin, deps };
    for (const item of ofShare) {
      const rendered = item.kind === "sign-off" ? null : toItem(item, link, itemContext);
      if (rendered) shown.push(rendered);
    }
  }
  const signOff = await signOffOf(tx, items);
  if (shown.length === 0 && !signOff) return null;
  return { message: { ...context.message, items: shown, signOff }, from: context.from };
}
