import { audit, type PinPosition } from "../account/audit";
import type { ClientInfo } from "../client-info/schema";
import type { Database } from "../db/database";
import { liveOnItsOwn, type CommentLive } from "../live/comment-live";
import { enqueueMemberItems } from "../notify/member-outbox";
import { notifyEnabled } from "../notify/notify-enabled";
import { personAvatarSrc } from "../routes";
import { logoVersion } from "../share/brand";
import type { Queryable } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import { lockShare } from "../share/share-lock";
import type { BlobLocation } from "../share/types";
import type { Comment, CommentCrop, CommentPriority } from "../store/types";
import { assigneeField, assigneeOf, commentAssigneeId } from "./assignees";
import { lockMembersShared } from "./members/locks";
import { personKey } from "./members/person-key";
import {
  commentMentionIds,
  mentionsField,
  personKeys,
  replaceMentions,
  withMentionLock,
  withMentions,
} from "./mentions";
import type { CommentCreate, CommentPatch } from "./schemas";
import { linkedShareId, type GuestComment } from "./share-links";
import { toDate, toMs } from "./times";
import { done, refuse, type QueryResult } from "./query-result";

/** Comments are reached through their project, so only the workspace's live projects' are. */

interface CommentRow {
  project_id: string;
  id: string;
  x: number;
  y: number;
  body: string;
  /** The author's name as it is now (`users.name`) on a team comment, else as posted. */
  author_name: string;
  /** Server-side only: compared with the session's user for `mine`, never sent. */
  author_user_id: string | null;
  status: Comment["status"];
  snapshot_id: string | null;
  page_id: string | null;
  /** Where on the live site it was placed (069); null on every other comment. */
  live: CommentLive | null;
  crop: CommentCrop | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
  edited_at: Date | null;
  /** Must fix, Should fix or Nit (055); null for none. */
  priority: CommentPriority | null;
  /** The browser it was posted from (052); null on comments from before. */
  client_info: ClientInfo | null;
  /** Its `origin` is 'client': a guest's comment, pulled from the review link. */
  from_client: boolean;
  /** Kept off review links (057). */
  team_only: boolean;
  /**
   * A team comment's author's avatar key, while they're an active member of
   * the comment's workspace and have a photo; else null. Server-side only.
   */
  author_avatar_key: string | null;
  /** The active members its words mention (062), by user id. Server-side only: sent as keys. */
  mention_ids: string[];
  /** Its assignee (063) while they're an active member, by user id; else null. Sent as a key. */
  assignee_user_id: string | null;
}

/**
 * The avatar of a team comment's author (4.11): only while they're an active
 * member of the comment's workspace (not removed, account not deleted), and
 * only where their avatar goes, as `lib/account/avatar.ts` reads it.
 */
const authorAvatarKey = (alias: string) => `CASE WHEN ${alias}.origin = 'team' THEN (
    SELECT avatar.key FROM memberships AS member
    JOIN projects AS home ON home.workspace_id = member.workspace_id
    JOIN users AS u ON u.id = member.user_id AND u.deleted_at IS NULL
    JOIN user_blobs AS avatar
      ON avatar.user_id = u.id AND avatar.key = u.avatar_blob_key
      AND starts_with(avatar.key, 'user/' || u.id::text || '/avatar/')
    WHERE home.id = ${alias}.project_id AND member.user_id = ${alias}.author_user_id)
  END AS author_avatar_key`;

/**
 * A team comment shows its author's name as it is now, so a rename shows
 * everywhere; the name it was posted under stands in once the account has
 * none (not given yet, or scrubbed when it was deleted for good).
 */
const columns = (alias: string) => `${alias}.project_id, ${alias}.id, ${alias}.x, ${alias}.y,
  ${alias}.body,
  CASE WHEN ${alias}.origin = 'team'
    THEN COALESCE((SELECT u.name FROM users AS u WHERE u.id = ${alias}.author_user_id),
      ${alias}.author_name)
    ELSE ${alias}.author_name END AS author_name,
  ${alias}.author_user_id, ${alias}.status, ${alias}.snapshot_id, ${alias}.page_id, ${alias}.live,
  ${alias}.crop,
  ${alias}.created_at, ${alias}.updated_at, ${alias}.resolved_at, ${alias}.edited_at,
  ${alias}.priority, ${alias}.client_info, ${alias}.origin = 'client' AS from_client,
  ${alias}.team_only, ${authorAvatarKey(alias)}, ${commentMentionIds(alias)},
  ${commentAssigneeId(alias)}`;
const COLUMNS = columns("comment");
const RETURNING = columns("comments");

/**
 * Whose comment a change may touch beyond its status (decision 6): its text
 * and crop are its author's alone, the owner's included. A client's comment
 * has no author account, so it's nobody's.
 */
const OWN = "comment.origin = 'team' AND comment.author_user_id";

/** Who changes a comment: the session's user, and whether they may delete anyone's (`comment.moderate`). */
export interface CommentActor {
  userId: string;
  canModerate: boolean;
}

/** The author's avatar in `workspaceId`, by their person key there; null without one. */
function authorAvatarOf(row: CommentRow, workspaceId: string): string | null {
  if (!row.author_avatar_key || !row.author_user_id) return null;
  const key = personKey(workspaceId, row.author_user_id);
  return personAvatarSrc(workspaceId, key, logoVersion(row.author_avatar_key));
}

/**
 * Never the author's user id: the wire format is the browser store's. Only
 * where the comment came from shows, as `fromClient` (a client's comment),
 * and, for `viewerId`, whether it's theirs (`mine`). A team member's photo
 * is a URL by their person key in `workspaceId` (`authorAvatar`), and the
 * members its words mention and its assignee are their keys (`mentions`,
 * `assignee`, `keyOf`).
 */
function toComment(
  row: CommentRow,
  workspaceId: string,
  viewerId?: string,
  keyOf: (userId: string) => string = personKeys(workspaceId),
): Comment {
  const mine = !row.from_client && viewerId !== undefined && row.author_user_id === viewerId;
  const authorAvatar = authorAvatarOf(row, workspaceId);
  return {
    id: row.id,
    projectId: row.project_id,
    x: row.x,
    y: row.y,
    body: row.body,
    author: row.author_name,
    status: row.status,
    createdAt: toMs(row.created_at),
    updatedAt: toMs(row.updated_at),
    ...(row.resolved_at ? { resolvedAt: toMs(row.resolved_at) } : {}),
    ...(row.edited_at ? { editedAt: toMs(row.edited_at) } : {}),
    ...(row.snapshot_id ? { snapshotId: row.snapshot_id } : {}),
    ...(row.page_id ? { pageId: row.page_id } : {}),
    ...(row.live ? { live: row.live } : {}),
    ...(row.crop ? { crop: row.crop } : {}),
    ...(row.priority ? { priority: row.priority } : {}),
    ...(row.client_info ? { clientInfo: row.client_info } : {}),
    ...(row.from_client ? { fromClient: true as const } : {}),
    ...(row.team_only ? { teamOnly: true as const } : {}),
    ...(mine ? { mine: true as const } : {}),
    ...(authorAvatar ? { authorAvatar } : {}),
    ...mentionsField(row.mention_ids, keyOf),
    ...assigneeField(row.assignee_user_id, keyOf),
  };
}

/**
 * The comments of the workspace's live projects (or of one), oldest first;
 * those `viewerId` wrote are `mine`, those of active members with a
 * photo carry it (`authorAvatar`), those whose words mention active
 * members carry their keys (`mentions`), and an active member's assignment
 * their key (`assignee`).
 */
export async function listComments(
  db: Queryable,
  workspaceId: string,
  projectId?: string,
  viewerId?: string,
): Promise<Comment[]> {
  const { rows } = await db.query<CommentRow>(
    `SELECT ${COLUMNS} FROM comments AS comment
     JOIN projects AS project ON project.id = comment.project_id
     WHERE project.workspace_id = $1 AND project.deleted_at IS NULL
       AND ($2::text IS NULL OR project.id = $2)
     ORDER BY comment.created_at, comment.id`,
    [workspaceId, projectId ?? null],
  );
  const keyOf = personKeys(workspaceId);
  return rows.map((row) => toComment(row, workspaceId, viewerId, keyOf));
}

/** Whether the comment's snapshot or page (when it names one) belongs to the project. */
async function surfaceExists(db: Queryable, projectId: string, input: CommentCreate) {
  const { rows } = await db.query<{ ok: boolean }>(
    `SELECT ($2::text IS NULL OR EXISTS (
         SELECT 1 FROM snapshots WHERE project_id = $1 AND id = $2))
       AND ($3::text IS NULL OR EXISTS (
         SELECT 1 FROM pages WHERE project_id = $1 AND id = $3)) AS ok`,
    [projectId, input.snapshotId ?? null, input.pageId ?? null],
  );
  return rows[0]?.ok === true;
}

/**
 * When a restored comment's (or reply's) words last changed: what the
 * browser says, kept between its creation and now, so the worst a made-up
 * value can do is mark the caller's own comment edited.
 */
export function clampEditedAt(editedAt: number | undefined, createdAt: number, now: number) {
  return editedAt === undefined ? null : Math.min(Math.max(editedAt, createdAt), now);
}

/**
 * Adds a comment to a live project of the workspace; never replaces one.
 * `authorUserId` is the signed-in member (null only for guests, who post
 * through their share), and sets the comment's origin for good: 'team' with
 * one, 'client' without. A team comment is posted under the member's own
 * name (`users.name`; the body's `author` only while they have none) and,
 * when it's one of theirs brought back by Undo, keeps `editedAt`
 * (`clampEditedAt`). A guest's (`guest`, read from the review link's own row,
 * `findGuestComment`) takes its words, name, position, creation, `editedAt`,
 * browser details and place on the live site from there, never from the
 * browser, so they can't be changed on the way in; one placed on the live
 * site sits on no snapshot or page (`unknown-surface` otherwise). A team comment keeps `clientInfo` as the route
 * recorded it (with the request's user agent). The priority is the body's
 * either way: for a guest's, what they picked as the owner's pull brought it
 * (any member may change it anyway); for an Undo, what it was. Only a team
 * comment can be team only (`teamOnly`): a guest's never is.
 * Run the project check first for a 404.
 */
export async function addComment(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  sent: CommentCreate,
  authorUserId: string | null,
  now: number,
  guest: GuestComment | null = null,
): Promise<QueryResult<Comment>> {
  const input = guest
    ? {
        ...sent,
        body: guest.body,
        author: guest.author,
        x: guest.x,
        y: guest.y,
        createdAt: guest.createdAt,
      }
    : sent;
  if (guest?.live && !liveOnItsOwn({ ...input, live: guest.live })) {
    return refuse("unknown-surface");
  }
  if (!(await surfaceExists(db, projectId, input))) return refuse("unknown-surface");
  const createdAt = input.createdAt ?? now;
  const resolvedAt = input.status === "resolved" ? (input.resolvedAt ?? now) : null;
  const editedAt = clampEditedAt(
    authorUserId ? input.editedAt : (guest?.editedAt ?? undefined),
    createdAt,
    now,
  );
  const clientInfo = guest ? guest.clientInfo : (sent.clientInfo ?? null);
  const live = guest ? guest.live : (sent.live ?? null);
  const { rows } = await db.query<CommentRow>(
    `INSERT INTO comments (project_id, id, x, y, body, author_name, author_user_id, status,
       snapshot_id, page_id, crop, created_at, updated_at, resolved_at, edited_at, origin,
       client_info, priority, team_only, live)
     SELECT project.id, $3, $4, $5, $6,
       COALESCE((SELECT name FROM users WHERE id = $8::uuid), $7), $8, $9, $10, $11,
       $12::jsonb, $13, $14, $15, $16,
       CASE WHEN $8::uuid IS NULL THEN 'client' ELSE 'team' END, $17::jsonb, $18,
       $8::uuid IS NOT NULL AND $19::boolean, $20::jsonb
     FROM projects AS project
     WHERE project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL
     ON CONFLICT (project_id, id) DO NOTHING RETURNING ${RETURNING}`,
    [
      workspaceId,
      projectId,
      input.id,
      input.x,
      input.y,
      input.body,
      input.author,
      authorUserId,
      input.status,
      input.snapshotId ?? null,
      input.pageId ?? null,
      input.crop ? JSON.stringify(input.crop) : null,
      toDate(createdAt),
      toDate(input.updatedAt ?? createdAt),
      resolvedAt === null ? null : toDate(resolvedAt),
      editedAt === null ? null : toDate(editedAt),
      clientInfo ? JSON.stringify(clientInfo) : null,
      sent.priority ?? null,
      sent.teamOnly === true,
      live ? JSON.stringify(live) : null,
    ],
  );
  return rows[0]
    ? done(toComment(rows[0], workspaceId, authorUserId ?? undefined))
    : refuse("exists");
}

/**
 * `addComment` for a member's comment whose words mention someone (`sent.mentions`, D22): the
 * comment, its mentions and their emails' outbox rows (when `notify`) in one transaction, under
 * the members lock shared (`withMentionLock`). An Undo bringing the comment back (`restore`)
 * writes the mentions too, and emails nobody (D34).
 */
export function addMentioningComment(
  db: Database,
  workspaceId: string,
  projectId: string,
  sent: CommentCreate & { mentions: string[] },
  authorUserId: string,
  now: number,
  notify: boolean = notifyEnabled(),
): Promise<QueryResult<Comment>> {
  return withMentionLock(db, workspaceId, async (tx) => {
    const added = await addComment(tx, workspaceId, projectId, sent, authorUserId, now);
    if (!added.ok) return added;
    const target = { projectId, commentId: added.value.id, replyId: null };
    const { keys, added: mentioned } = await replaceMentions(
      tx,
      workspaceId,
      target,
      sent.mentions,
      authorUserId,
    );
    const item = { workspaceId, ...target, actorUserId: authorUserId };
    await enqueueMemberItems(tx, "mention", item, mentioned, notify && sent.restore !== true);
    return done(withMentions(added.value, keys));
  });
}

/**
 * Edits a comment's text, resolves or reopens it, sets or clears its priority
 * (null), or adds its crop. Any member resolves, reopens and sets the
 * priority, on anyone's comment; only the author changes the text or crop, so
 * a patch with either matches only `actor`'s own comment. Null when there's no
 * such comment, or one the patch may not change: the same answer, so nothing
 * about the comment shows. Different text marks it edited (`edited_at`); the
 * same text, a status, a priority or a crop never does.
 */
export async function updateComment(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  id: string,
  patch: CommentPatch,
  now: number,
  actor: Pick<CommentActor, "userId">,
): Promise<Comment | null> {
  const { rows } = await db.query<CommentRow>(
    `UPDATE comments AS comment SET
       body = COALESCE($4, comment.body),
       edited_at = CASE WHEN $4 <> comment.body THEN $7 ELSE comment.edited_at END,
       status = COALESCE($5, comment.status),
       resolved_at = CASE
         WHEN $5::text IS NULL THEN comment.resolved_at
         WHEN $5 = 'resolved' THEN COALESCE(comment.resolved_at, $7)
       END,
       crop = COALESCE($6::jsonb, comment.crop),
       priority = CASE WHEN $9::boolean THEN $10::text ELSE comment.priority END,
       updated_at = $7
     FROM projects AS project
     WHERE project.id = comment.project_id AND project.workspace_id = $1
       AND project.deleted_at IS NULL AND comment.project_id = $2 AND comment.id = $3
       AND (($4::text IS NULL AND $6::jsonb IS NULL) OR (${OWN} = $8::uuid))
     RETURNING ${COLUMNS}`,
    [
      workspaceId,
      projectId,
      id,
      patch.body ?? null,
      patch.status ?? null,
      patch.crop ? JSON.stringify(patch.crop) : null,
      toDate(now),
      actor.userId,
      patch.priority !== undefined,
      patch.priority ?? null,
    ],
  );
  return rows[0] ? toComment(rows[0], workspaceId, actor.userId) : null;
}

/**
 * `updateComment`, and when it resolves or reopens a client's comment, the
 * same on the review link's row, in one transaction (4.12): resolving locks
 * the client's edits at once, without waiting for a browser's push, and
 * reopening unlocks them. A client's edit and a resolve meet on the link
 * row's lock, so whichever commits second sees the other. New words that
 * carry who they mention (`patch.mentions`, only ever with `body`, so only
 * the author's) replace the comment's mentions in the same transaction,
 * under the members lock shared (`withMentionLock`), and queue an email for
 * each member they newly mention (when `notify`); without them the
 * mentions stay as they are and no members lock is taken.
 */
export async function changeComment(
  db: Database,
  workspaceId: string,
  projectId: string,
  id: string,
  patch: CommentPatch,
  now: number,
  actor: Pick<CommentActor, "userId">,
  notify: boolean = notifyEnabled(),
): Promise<Comment | null> {
  const { mentions } = patch;
  const remention = async (tx: Queryable, updated: Comment, keys: string[]) => {
    const target = { projectId, commentId: id, replyId: null };
    const replaced = await replaceMentions(tx, workspaceId, target, keys, actor.userId);
    const item = { workspaceId, ...target, actorUserId: actor.userId };
    await enqueueMemberItems(tx, "mention", item, replaced.added, notify);
    return withMentions(updated, replaced.keys);
  };
  const change = async (tx: Queryable) => {
    const updated = await updateComment(tx, workspaceId, projectId, id, patch, now, actor);
    if (!updated) return null;
    const comment = mentions === undefined ? updated : await remention(tx, updated, mentions);
    if (!comment.fromClient || !patch.status) return comment;
    const shareId = await linkedShareId(tx, workspaceId, projectId);
    if (shareId) {
      await createPostgresStore(tx).setClientCommentStatus(shareId, id, {
        status: comment.status,
        resolvedAt: comment.resolvedAt ?? null,
        updatedAt: comment.updatedAt,
      });
    }
    return comment;
  };
  return mentions === undefined ? db.transaction(change) : withMentionLock(db, workspaceId, change);
}

/** A team-only change, and the link's files it took off: discard them once it commits. */
export interface TeamOnlyChange<T> {
  value: T;
  discard: BlobLocation[];
}

/**
 * Whose comment or reply may change who sees it (D9): its author's, and the
 * owner's (`canModerate`), both ways. Only the team's: a client's never is.
 * The query passes the actor's user id as $4 and `canModerate` as $5.
 */
export const MAY_SHARE = (alias: string) =>
  `${alias}.origin = 'team' AND ($5::boolean OR ${alias}.author_user_id = $4::uuid)`;

/**
 * Makes a team comment team only, or shows it to clients again (D9-D12):
 * its author or the owner, both ways. `not-found` (a 404) for anything else,
 * as for a comment that isn't there. Never an edit: `edited_at` stays.
 *
 * Making it team only takes it off the project's review link in the same
 * transaction (D11, layer 1), with its team replies (the foreign key's
 * cascade) and its crop's row: under the share's lock, then the link row's
 * lock, so a push and a guest's reply each go wholly before or after. A
 * comment a client has replied to, pulled or still on the link, can't be
 * (`has-client-replies`, D10): that reply would go with it. Showing it only
 * clears the flag; the next push puts it on the link, with its replies that
 * were never team only (the others stay so, B2).
 */
export async function setCommentTeamOnly(
  db: Database,
  target: { workspaceId: string; projectId: string; id: string },
  teamOnly: boolean,
  now: number,
  actor: CommentActor,
): Promise<QueryResult<TeamOnlyChange<Comment>>> {
  return db.transaction(async (tx) => {
    const shareId = teamOnly ? await linkedShareId(tx, target.workspaceId, target.projectId) : null;
    if (shareId) {
      await lockShare(tx, shareId);
      await tx.query(
        "SELECT 1 FROM squint_share_comments WHERE share_id = $1 AND id = $2 FOR UPDATE",
        [shareId, target.id],
      );
    }
    return flipComment(tx, target, teamOnly, now, actor, shareId);
  });
}

/** Whether a client has replied to the comment: pulled into the workspace, or still on `shareId`. */
async function hasClientReplies(
  tx: Queryable,
  projectId: string,
  commentId: string,
  shareId: string | null,
): Promise<boolean> {
  const { rows } = await tx.query<{ found: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM comment_replies
         WHERE project_id = $1 AND comment_id = $2 AND origin = 'client')
       OR EXISTS (SELECT 1 FROM squint_share_replies
         WHERE share_id = $3 AND comment_id = $2 AND origin = 'client') AS found`,
    [projectId, commentId, shareId],
  );
  return rows[0]?.found === true;
}

/** `setCommentTeamOnly` inside its transaction, holding the link's lock (`shareId`) when hiding. */
async function flipComment(
  tx: Queryable,
  { workspaceId, projectId, id }: { workspaceId: string; projectId: string; id: string },
  teamOnly: boolean,
  now: number,
  actor: CommentActor,
  shareId: string | null,
): Promise<QueryResult<TeamOnlyChange<Comment>>> {
  const { rows: found } = await tx.query(
    `SELECT 1 FROM comments AS comment JOIN projects AS project ON project.id = comment.project_id
     WHERE project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL
       AND comment.id = $3 AND ${MAY_SHARE("comment")}
     FOR UPDATE OF comment`,
    [workspaceId, projectId, id, actor.userId, actor.canModerate],
  );
  if (found.length === 0) return refuse("not-found");
  if (teamOnly && (await hasClientReplies(tx, projectId, id, shareId))) {
    return refuse("has-client-replies");
  }
  const { rows } = await tx.query<CommentRow>(
    `UPDATE comments AS comment SET team_only = $3, updated_at = $4
     WHERE comment.project_id = $1 AND comment.id = $2
     RETURNING ${COLUMNS}`,
    [projectId, id, teamOnly, toDate(now)],
  );
  const row = rows[0];
  if (!row) return refuse("not-found");
  const discard = shareId ? await takeOffLink(tx, shareId, "comment", id) : [];
  return done({ value: toComment(row, workspaceId, actor.userId), discard });
}

/**
 * Deletes the owner's row of a comment (its team replies go with it, by the
 * foreign key) or of a reply from the link `shareId`, and a comment's crop's
 * row, so the link can't serve it. Where that crop's file was, to discard.
 */
export async function takeOffLink(
  tx: Queryable,
  shareId: string,
  kind: "comment" | "reply",
  id: string,
): Promise<BlobLocation[]> {
  const table = kind === "comment" ? "squint_share_comments" : "squint_share_replies";
  const { rows } = await tx.query(
    `DELETE FROM ${table} WHERE share_id = $1 AND id = $2 AND origin = 'owner' RETURNING id`,
    [shareId, id],
  );
  if (kind === "reply" || rows.length === 0) return [];
  return createPostgresStore(tx).deleteBlobs(shareId, [`crop:${id}`]);
}

/** Where a moved pin was before: the row's own place, read under its lock. */
interface MovedRow extends CommentRow {
  from_x: number;
  from_y: number;
}

/**
 * Moves a comment's pin on its surface (D41-D44): its team author's, or for
 * the owner (`canModerate`) anyone's, a client's included. `not-found` (a
 * 404) for anything else, as for a comment that isn't there, and for a
 * website comment from before snapshots (no snapshot or page: its place is
 * relative to a frame whose layout changes). One transaction: the row is
 * locked, moved, and the move audited (`comment.moved`) with where it was
 * as read under that lock, so two racing moves each record their true
 * predecessor. `cropPin` (where the pin was, in surface px) becomes the
 * crop's `pin` on the first move only, so its thumbnail stays centred on the
 * marker drawn in it. Never an edit: `edited_at` stays; `updated_at` moves.
 */
export async function moveComment(
  db: Database,
  target: { workspaceId: string; projectId: string; id: string },
  move: { position: PinPosition; cropPin?: PinPosition },
  now: number,
  actor: CommentActor,
): Promise<QueryResult<Comment>> {
  const { workspaceId, projectId, id } = target;
  const { position, cropPin } = move;
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<MovedRow>(
      `WITH prior AS (
         SELECT comment.x, comment.y FROM comments AS comment
         JOIN projects AS project ON project.id = comment.project_id
         WHERE project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL
           AND comment.id = $3 AND (comment.snapshot_id IS NOT NULL OR comment.page_id IS NOT NULL)
           AND ($5::boolean OR (comment.origin = 'team' AND comment.author_user_id = $4::uuid))
         FOR UPDATE OF comment)
       UPDATE comments AS comment SET x = $6, y = $7, updated_at = $8,
         crop = CASE
           WHEN $9::jsonb IS NOT NULL AND comment.crop IS NOT NULL AND NOT (comment.crop ? 'pin')
             THEN jsonb_set(comment.crop, '{pin}', $9::jsonb)
           ELSE comment.crop END
       FROM prior WHERE comment.project_id = $2 AND comment.id = $3
       RETURNING ${COLUMNS}, prior.x AS from_x, prior.y AS from_y`,
      [
        workspaceId,
        projectId,
        id,
        actor.userId,
        actor.canModerate,
        position.x,
        position.y,
        toDate(now),
        cropPin ? JSON.stringify(cropPin) : null,
      ],
    );
    const row = rows[0];
    if (!row) return refuse("not-found");
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "comment.moved",
        target: { type: "project", id: projectId },
        fields: ["position"],
        meta: { comment: id, from: { x: row.from_x, y: row.from_y }, to: position },
      },
      now,
    );
    return done(toComment(row, workspaceId, actor.userId));
  });
}

/**
 * Places a live pin again (W47b, D18): the comment placed on the live site gets a new route,
 * anchor, viewport and breakpoint (`live`), and its pin's place (`x`, `y`) becomes the anchor's
 * spot in the viewport. The same rights as `moveComment`: its team author's, or for the owner
 * (`canModerate`) anyone's. `not-found` (a 404) for anyone else, as for a comment that isn't
 * there or isn't on the live site. Everything else stays: its id, words, status, thread and
 * crop, which still shows what was there. Audited as a move (`comment.moved`), from and to the
 * pin's place in the viewport, under the row's lock. Never an edit: `edited_at` stays;
 * `updated_at` moves. Callers check that live websites are on first (`takesLiveComments`).
 */
export async function replaceLiveAnchor(
  db: Database,
  target: { workspaceId: string; projectId: string; id: string },
  live: CommentLive,
  now: number,
  actor: CommentActor,
): Promise<QueryResult<Comment>> {
  const { workspaceId, projectId, id } = target;
  const to = { x: live.anchor.viewportXPct, y: live.anchor.viewportYPct };
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<MovedRow>(
      `WITH prior AS (
         SELECT comment.x, comment.y FROM comments AS comment
         JOIN projects AS project ON project.id = comment.project_id
         WHERE project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL
           AND comment.id = $3 AND comment.live IS NOT NULL
           AND ($5::boolean OR (comment.origin = 'team' AND comment.author_user_id = $4::uuid))
         FOR UPDATE OF comment)
       UPDATE comments AS comment SET live = $6::jsonb, x = $7, y = $8, updated_at = $9
       FROM prior WHERE comment.project_id = $2 AND comment.id = $3
       RETURNING ${COLUMNS}, prior.x AS from_x, prior.y AS from_y`,
      [
        workspaceId,
        projectId,
        id,
        actor.userId,
        actor.canModerate,
        JSON.stringify(live),
        to.x,
        to.y,
        toDate(now),
      ],
    );
    const row = rows[0];
    if (!row) return refuse("not-found");
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "comment.moved",
        target: { type: "project", id: projectId },
        fields: ["position"],
        meta: { comment: id, from: { x: row.from_x, y: row.from_y }, to },
      },
      now,
    );
    return done(toComment(row, workspaceId, actor.userId));
  });
}

/**
 * Assigns a comment to the active member of the workspace whose person key is `assignee`, or
 * leaves it unassigned (null): any member, on any comment of a live project, a client's and a
 * team-only one included (D27). One transaction in §6's "Assign" order: the workspace's members
 * lock shared (L1), so a member being removed is either still in, or already gone and refused
 * (`not-a-member`, a 422); then the comment's row, locked to read who had it; then the outbox.
 * A new assignee other than the actor gets an email (when `notify`); unassigning, assigning
 * yourself and assigning whoever already has it email nobody (D34). `not-found` (a 404) for a
 * comment that isn't there. Never an edit, and not a change a review link hears of: neither
 * `edited_at` nor `updated_at` moves.
 */
export async function assignComment(
  db: Database,
  target: { workspaceId: string; projectId: string; id: string },
  assignee: string | null,
  actor: Pick<CommentActor, "userId">,
  notify: boolean = notifyEnabled(),
): Promise<QueryResult<Comment>> {
  const { workspaceId, projectId, id } = target;
  return db.transaction(async (tx) => {
    await lockMembersShared(tx, workspaceId);
    const userId = assignee === null ? null : await assigneeOf(tx, workspaceId, assignee);
    if (assignee !== null && userId === null) return refuse("not-a-member");
    const { rows: before } = await tx.query<{ assignee_id: string | null }>(
      `SELECT comment.assignee_id::text AS assignee_id FROM comments AS comment
       JOIN projects AS project ON project.id = comment.project_id
       WHERE project.workspace_id = $1 AND project.deleted_at IS NULL
         AND comment.project_id = $2 AND comment.id = $3
       FOR UPDATE OF comment`,
      [workspaceId, projectId, id],
    );
    if (!before[0]) return refuse("not-found");
    const { rows } = await tx.query<CommentRow>(
      `UPDATE comments AS comment SET assignee_id = $4
       FROM projects AS project
       WHERE project.id = comment.project_id AND project.workspace_id = $1
         AND project.deleted_at IS NULL AND comment.project_id = $2 AND comment.id = $3
       RETURNING ${COLUMNS}`,
      [workspaceId, projectId, id, userId],
    );
    const row = rows[0];
    if (!row) return refuse("not-found");
    if (userId !== null && userId !== before[0].assignee_id) {
      const item = {
        workspaceId,
        projectId,
        commentId: id,
        replyId: null,
        actorUserId: actor.userId,
      };
      await enqueueMemberItems(tx, "assigned", item, [userId], notify);
    }
    return done(toComment(row, workspaceId, actor.userId));
  });
}

/**
 * Copies a client's edit from the review link (`guest`, `findGuestComment`)
 * onto their comment in the workspace (4.12): its words and `edited_at` (and
 * `updated_at`, as the link's moved), only where the link's edit is newer
 * than the one already here. Never inserts,
 * so an edit to a comment the team has deleted is dropped, not brought back.
 * The comment as it is now, or null when the live project has no such
 * client comment.
 */
export async function applyClientEdit(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  id: string,
  guest: GuestComment,
): Promise<Comment | null> {
  const where = `project.id = comment.project_id AND project.workspace_id = $1
       AND project.deleted_at IS NULL AND comment.project_id = $2 AND comment.id = $3
       AND comment.origin = 'client'`;
  if (guest.editedAt !== null) {
    const { rows } = await db.query<CommentRow>(
      `UPDATE comments AS comment
       SET body = $4, edited_at = $5, updated_at = GREATEST(comment.updated_at, $5)
       FROM projects AS project
       WHERE ${where} AND (comment.edited_at IS NULL OR comment.edited_at < $5)
       RETURNING ${COLUMNS}`,
      [workspaceId, projectId, id, guest.body, toDate(guest.editedAt)],
    );
    if (rows[0]) return toComment(rows[0], workspaceId);
  }
  // Already as new as the link's (a repeated pull, another tab): answer it as it is.
  const { rows } = await db.query<CommentRow>(
    `SELECT ${COLUMNS} FROM comments AS comment JOIN projects AS project ON ${where}`,
    [workspaceId, projectId, id],
  );
  return rows[0] ? toComment(rows[0], workspaceId) : null;
}

/**
 * Deletes `actor`'s own comment, or, for someone who may moderate (the
 * owner), anyone's, a client's included. False when there's no such comment
 * or it isn't theirs to delete.
 */
export async function deleteComment(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  id: string,
  actor: CommentActor,
): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM comments AS comment USING projects AS project
     WHERE project.id = comment.project_id AND project.workspace_id = $1
       AND project.deleted_at IS NULL AND comment.project_id = $2 AND comment.id = $3
       AND ($5::boolean OR (${OWN} = $4::uuid))
     RETURNING comment.id`,
    [workspaceId, projectId, id, actor.userId, actor.canModerate],
  );
  return rows.length === 1;
}

/**
 * Puts the comments of a project that sit on no surface (a website's live
 * frame, from before snapshots) on page `pageId`, as the browser does when a
 * screenshot replaces the website (`placeComment`). Their position stays.
 * Comments placed on the live site (`live`) stay where they are: their
 * position is in the site's viewport, not on any page.
 * Run inside the source change's transaction, once the project is checked.
 */
export async function placeFrameComments(
  tx: Queryable,
  projectId: string,
  pageId: string,
): Promise<void> {
  await tx.query(
    `UPDATE comments SET page_id = $2
     WHERE project_id = $1 AND snapshot_id IS NULL AND page_id IS NULL AND live IS NULL`,
    [projectId, pageId],
  );
}
