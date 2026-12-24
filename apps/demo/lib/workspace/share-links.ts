import { audit } from "../account/audit";
import { type ClientInfo, parseClientInfo } from "../client-info/schema";
import { hashPassword } from "../auth/password";
import type { Database } from "../db/database";
import { commentLiveSchema, type CommentLive } from "../live/comment-live";
import type { Queryable } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import { purgeTeamOnly } from "../share/service";
import { shareServices } from "../share/server";
import { lockShare } from "../share/share-lock";
import { openSignOff, toSignOff } from "../share/sign-offs";
import type { BlobLocation, SignOff } from "../share/types";
import { isExpired } from "../share/retention";
import { closure } from "../share/review-state";
import {
  effectiveDeadline,
  extendedDeadline,
  reviewClosed,
  windowHours,
  type Extension,
} from "../share/review-window";
import { secretMatches } from "../share/tokens";
import { authSecretKey, openSecret, sealSecret } from "./sealed-secrets";
import type { ShareAttach, ShareSettings, ShareSync } from "./schemas";
import { toDate, toMs, toMsOrNull } from "./times";
import { done, refuse, type QueryResult } from "./query-result";
import type {
  LinkReviewState,
  OwnerShareLink,
  ReopenedState,
  ReviewControlsState,
  ReviewWindowState,
  SharePasswordState,
  ShareSettingsState,
  SignOffHistoryEntry,
} from "./types";

/**
 * A workspace project's review link (023). Its token and owner key are sealed
 * at rest (`sealed-secrets.ts`), each bound to its workspace, project and
 * field, and only opened for a member of that workspace.
 */

/** What a link's secret is sealed to: its workspace, project and field. */
export const linkSecretContext = (
  workspaceId: string,
  projectId: string,
  field: "token" | "owner-key",
) => `share-link:${workspaceId}:${projectId}:${field}`;
const context = linkSecretContext;

interface LinkRow {
  share_id: string;
  token_sealed: string;
  owner_key_sealed: string;
  cursor: string | number;
  last_synced_at: Date | null;
  share_created_at: string | number;
  review_window_hours: number | null;
  review_ends_at: string | number | null;
  comments_paused_at: string | number | null;
  password_set_at: Date | null;
}

/** A link's review window and controls as stored (022, 035, 058). */
export interface ReviewControls {
  createdAt: number;
  hours: number | null;
  extendedUntil: number | null;
  commentsPausedAt: number | null;
}

/** `ReviewControls` from a row's columns (bigints come back as strings). */
export function reviewControls(
  createdAt: string | number,
  hours: number | null,
  extendedUntil: string | number | null,
  commentsPausedAt: string | number | null,
): ReviewControls {
  return {
    createdAt: Number(createdAt),
    hours: hours === null ? null : Number(hours),
    extendedUntil: extendedUntil === null ? null : Number(extendedUntil),
    commentsPausedAt: commentsPausedAt === null ? null : Number(commentsPausedAt),
  };
}

/**
 * A link's review window as the API sends it: counted from the share's
 * creation, or to where an Extend moved it, and since when comments are
 * paused.
 */
export function reviewWindowState(
  controls: ReviewControls,
): ReviewWindowState & ReviewControlsState {
  const { createdAt, hours, extendedUntil, commentsPausedAt } = controls;
  return {
    reviewWindowHours: hours,
    reviewEndsAt: effectiveDeadline(createdAt, hours, extendedUntil),
    extendedUntil,
    commentsPausedAt,
  };
}

/**
 * `reviewWindowState` with the link's open sign-off, and whether the link
 * takes comments at `now`.
 */
function linkReviewState(
  controls: ReviewControls,
  signOff: SignOff | null,
  now: number,
): LinkReviewState {
  const state = reviewWindowState(controls);
  const review = {
    reviewEndsAt: state.reviewEndsAt,
    commentsPaused: state.commentsPausedAt !== null,
    signedOff: signOff !== null,
  };
  return { ...state, signOff, closure: closure(review, now) };
}

/** Whether a link has a password, from when it was set (null without one). */
export function passwordState(setAt: Date | null): SharePasswordState {
  return { hasPassword: setAt !== null, passwordSetAt: toMsOrNull(setAt) };
}

/** A live project's link with its secrets, or null when it has none. */
export async function getShareLink(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  secret?: string,
): Promise<OwnerShareLink | null> {
  const { rows } = await db.query<LinkRow>(
    `SELECT link.share_id, link.token_sealed, link.owner_key_sealed, link.cursor,
       link.last_synced_at, share.created_at AS share_created_at, share.review_window_hours,
       share.review_ends_at, share.comments_paused_at, share.password_set_at
     FROM project_share_links AS link
     JOIN projects AS project
       ON project.workspace_id = link.workspace_id AND project.id = link.project_id
     JOIN squint_shares AS share ON share.id = link.share_id
     WHERE link.workspace_id = $1 AND link.project_id = $2 AND project.deleted_at IS NULL`,
    [workspaceId, projectId],
  );
  const row = rows[0];
  if (!row) return null;
  const createdAt = Number(row.share_created_at);
  return {
    id: row.share_id,
    token: openSecret(
      row.token_sealed,
      context(workspaceId, projectId, "token"),
      authSecretKey(secret),
    ),
    ownerKey: openSecret(
      row.owner_key_sealed,
      context(workspaceId, projectId, "owner-key"),
      authSecretKey(secret),
    ),
    createdAt,
    cursor: Number(row.cursor),
    ...(row.last_synced_at ? { lastSyncedAt: toMs(row.last_synced_at) } : {}),
    ...reviewWindowState(
      reviewControls(
        createdAt,
        row.review_window_hours,
        row.review_ends_at,
        row.comments_paused_at,
      ),
    ),
    ...passwordState(row.password_set_at),
  };
}

interface ShareRow {
  token_hash: string;
  owner_key_hash: string;
  workspace_id: string | null;
  project_id: string | null;
  expires_at: string | number | null;
}

/** The share, if `input` holds its token and owner key and it hasn't expired. */
async function provenShare(tx: Queryable, input: ShareAttach, now: number) {
  const { rows } = await tx.query<ShareRow>(
    `SELECT token_hash, owner_key_hash, workspace_id, project_id, expires_at
     FROM squint_shares WHERE id = $1 FOR UPDATE`,
    [input.shareId],
  );
  const row = rows[0];
  if (!row) return null;
  const expiresAt = row.expires_at === null ? null : Number(row.expires_at);
  const proven =
    secretMatches(input.ownerKey, row.owner_key_hash) &&
    secretMatches(input.token, row.token_hash) &&
    !isExpired(expiresAt, now);
  return proven ? row : null;
}

/** What attaching takes besides the proof: the pull position, and who's attaching it. */
interface AttachExtras {
  cursor?: number;
  lastSyncedAt?: number;
  /**
   * The member attaching it, recorded as who invited the link's reviewers.
   * The first one stays: attaching again (a retry, an import) never changes it.
   */
  invitedBy?: string;
}

/**
 * Makes a share the review link of a live project of the workspace. The
 * caller proves it owns the share with its owner key (checked against
 * `owner_key_hash`) and token; a share made without signing in then joins the
 * workspace and stops deleting itself after 30 days. With a `reviewWindow`
 * the link takes it, which replaces any extension (D37), as choosing one in
 * Settings does; without one it keeps the window it has. A share already
 * in another workspace, or on another project, answers like an unknown one.
 * It's the first moment the share has a project, so the owner's rows of
 * anything the project keeps to its team go (D41, layer 3): an older browser
 * may have made the link with them. How many went (`purged`): the caller
 * then drops their crops (`sweepShareBlobs`), once this commits. Run inside a
 * transaction: it takes the share's lock (`lockShare`) first.
 */
export async function attachShare(
  tx: Queryable,
  workspaceId: string,
  projectId: string,
  input: ShareAttach & AttachExtras,
  now: number,
  secret?: string,
): Promise<QueryResult<{ purged: number }>> {
  await lockShare(tx, input.shareId);
  const { rows: project } = await tx.query(
    `SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [workspaceId, projectId],
  );
  if (project.length === 0) return refuse("not-found");
  const share = await provenShare(tx, input, now);
  if (!share) return refuse("not-found");
  const elsewhere =
    share.workspace_id !== null &&
    (share.workspace_id !== workspaceId || share.project_id !== projectId);
  if (elsewhere) return refuse("not-found");
  const { rows: linked } = await tx.query<{ share_id: string }>(
    "SELECT share_id FROM project_share_links WHERE workspace_id = $1 AND project_id = $2",
    [workspaceId, projectId],
  );
  if (linked[0] && linked[0].share_id !== input.shareId) return refuse("linked");
  await tx.query(
    `UPDATE squint_shares SET workspace_id = $2, project_id = $3, expires_at = NULL,
       invited_by_user_id = COALESCE(invited_by_user_id, $4::uuid),
       review_window_hours = CASE WHEN $5::boolean THEN $6::integer ELSE review_window_hours END,
       review_ends_at = CASE WHEN $5::boolean THEN NULL ELSE review_ends_at END
     WHERE id = $1`,
    [
      input.shareId,
      workspaceId,
      projectId,
      input.invitedBy ?? null,
      input.reviewWindow !== undefined,
      input.reviewWindow === undefined ? null : windowHours(input.reviewWindow),
    ],
  );
  await tx.query(
    `INSERT INTO project_share_links
       (workspace_id, project_id, share_id, token_sealed, owner_key_sealed, cursor, last_synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (workspace_id, project_id) DO UPDATE SET token_sealed = EXCLUDED.token_sealed,
       owner_key_sealed = EXCLUDED.owner_key_sealed,
       cursor = GREATEST(project_share_links.cursor, EXCLUDED.cursor)`,
    [
      workspaceId,
      projectId,
      input.shareId,
      sealSecret(input.token, context(workspaceId, projectId, "token"), authSecretKey(secret)),
      sealSecret(
        input.ownerKey,
        context(workspaceId, projectId, "owner-key"),
        authSecretKey(secret),
      ),
      input.cursor ?? 0,
      input.lastSyncedAt === undefined ? null : toDate(input.lastSyncedAt),
    ],
  );
  return done({ purged: await purgeTeamOnly(createPostgresStore(tx, true), input.shareId) });
}

/** Records the owner's pull position; the cursor never moves back. False without a link. */
export async function syncShareLink(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  sync: ShareSync,
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE project_share_links AS link
     SET cursor = GREATEST(link.cursor, $3), last_synced_at = $4
     FROM projects AS project
     WHERE project.workspace_id = link.workspace_id AND project.id = link.project_id
       AND project.deleted_at IS NULL AND link.workspace_id = $1 AND link.project_id = $2
     RETURNING link.share_id`,
    [workspaceId, projectId, sync.cursor, toDate(sync.lastSyncedAt)],
  );
  return rows.length === 1;
}

/**
 * Changes a live project's review link settings, either or both: how long
 * its clients can comment (still counted from the link's creation), and who
 * it's for (`clientName`, cleaned; null clears it). Records who changed what:
 * the fields, and the new window, never the client's name. Shortened past the
 * time already gone, the review closes at once; lengthened, a closed review
 * opens again. A window chosen replaces any extension (D37): it counts from
 * the link's creation again. Paused comments stay paused. Only a workspace's
 * link has these settings. Null without a link.
 */
export async function changeShareSettings(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  settings: ShareSettings,
  now: number,
): Promise<ShareSettingsState | null> {
  const { workspaceId } = actor;
  const { reviewWindow, clientName } = settings;
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{
      created_at: string | number;
      review_window_hours: number | null;
      review_ends_at: string | number | null;
      comments_paused_at: string | number | null;
      client_name: string | null;
    }>(
      `UPDATE squint_shares AS share SET
         review_window_hours = CASE WHEN $3::boolean THEN $4::integer ELSE share.review_window_hours END,
         review_ends_at = CASE WHEN $3::boolean THEN NULL ELSE share.review_ends_at END,
         client_name = CASE WHEN $5::boolean THEN $6::text ELSE share.client_name END
       FROM project_share_links AS link
       JOIN projects AS project
         ON project.workspace_id = link.workspace_id AND project.id = link.project_id
       WHERE share.id = link.share_id AND link.workspace_id = $1 AND link.project_id = $2
         AND project.deleted_at IS NULL
       RETURNING share.created_at, share.review_window_hours, share.review_ends_at,
         share.comments_paused_at, share.client_name`,
      [
        workspaceId,
        projectId,
        reviewWindow !== undefined,
        reviewWindow === undefined ? null : windowHours(reviewWindow),
        clientName !== undefined,
        clientName ?? null,
      ],
    );
    const row = rows[0];
    if (!row) return null;
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "share.settings_changed",
        target: { type: "project", id: projectId },
        fields: [
          ...(reviewWindow === undefined ? [] : ["reviewWindow"]),
          ...(clientName === undefined ? [] : ["clientName"]),
        ],
        ...(reviewWindow === undefined ? {} : { meta: { reviewWindow } }),
      },
      now,
    );
    return {
      ...reviewWindowState(
        reviewControls(
          row.created_at,
          row.review_window_hours,
          row.review_ends_at,
          row.comments_paused_at,
        ),
      ),
      clientName: row.client_name,
    };
  });
}

interface ControlsRow {
  share_id: string;
  created_at: string | number;
  review_window_hours: number | null;
  review_ends_at: string | number | null;
  comments_paused_at: string | number | null;
}

/**
 * The review controls of a live project's link, its row locked for the change
 * that follows: the share's lock first (`lockShare`), as every change of a
 * link's rows takes it, then the row. With its open sign-off, read after the
 * row lock in a statement of its own, so a guest's Finish committed while it
 * waited is seen (and one that comes later waits for this transaction). Null
 * without a link (or one replaced since). Run inside a transaction.
 */
async function lockedControls(
  tx: Queryable,
  workspaceId: string,
  projectId: string,
): Promise<{ shareId: string; controls: ReviewControls; signOff: SignOff | null } | null> {
  const shareId = await linkedShareId(tx, workspaceId, projectId);
  if (!shareId) return null;
  await lockShare(tx, shareId);
  const { rows } = await tx.query<ControlsRow>(
    `SELECT share.id AS share_id, share.created_at, share.review_window_hours,
       share.review_ends_at, share.comments_paused_at
     FROM squint_shares AS share
     JOIN project_share_links AS link ON link.share_id = share.id
     JOIN projects AS project
       ON project.workspace_id = link.workspace_id AND project.id = link.project_id
     WHERE share.id = $1 AND link.workspace_id = $2 AND link.project_id = $3
       AND project.deleted_at IS NULL
     FOR NO KEY UPDATE OF share`,
    [shareId, workspaceId, projectId],
  );
  const row = rows[0];
  if (!row) return null;
  const { created_at, review_window_hours, review_ends_at, comments_paused_at } = row;
  return {
    shareId,
    controls: reviewControls(created_at, review_window_hours, review_ends_at, comments_paused_at),
    signOff: await openSignOff(tx, shareId),
  };
}

/**
 * Extends a live project's review link by `by` (D17): from the later of now
 * and the window's current end, kept as its own end (`review_ends_at`), so a
 * closed review opens again. Paused comments stay paused (an Extend never
 * resumes them), and a finished review stays finished (only Reopen reopens
 * it). Audited with how much (`share.review_extended`). Refused (`no-limit`)
 * on a link without a limit, which has nothing to extend.
 */
export async function extendReview(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  by: Extension,
  now: number,
): Promise<QueryResult<LinkReviewState>> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const link = await lockedControls(tx, workspaceId, projectId);
    if (!link) return refuse("not-found");
    const { controls } = link;
    const endsAt = reviewWindowState(controls).reviewEndsAt;
    if (endsAt === null) return refuse("no-limit");
    const extendedUntil = extendedDeadline(endsAt, now, by);
    await tx.query("UPDATE squint_shares SET review_ends_at = $2 WHERE id = $1", [
      link.shareId,
      extendedUntil,
    ]);
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "share.review_extended",
        target: { type: "project", id: projectId },
        fields: ["reviewEndsAt"],
        meta: { extendBy: by },
      },
      now,
    );
    return done(linkReviewState({ ...controls, extendedUntil }, link.signOff, now));
  });
}

/**
 * Pauses (`paused`) or resumes comments on a live project's review link:
 * while paused, guests can read but can't comment, reply, edit or take
 * snapshots, whatever the window says. Pausing again keeps when it began.
 * Pausing a finished review is refused (`signed-off`, D43): Reopen resumes
 * anyway. Resuming is always taken. Audited when it changes
 * (`share.comments_paused` / `share.comments_resumed`).
 */
export async function setCommentsPaused(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  paused: boolean,
  now: number,
): Promise<QueryResult<LinkReviewState>> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const link = await lockedControls(tx, workspaceId, projectId);
    if (!link) return refuse("not-found");
    const { controls, signOff } = link;
    if (paused && signOff) return refuse("signed-off");
    if ((controls.commentsPausedAt !== null) === paused) {
      return done(linkReviewState(controls, signOff, now));
    }
    const commentsPausedAt = paused ? now : null;
    await tx.query("UPDATE squint_shares SET comments_paused_at = $2 WHERE id = $1", [
      link.shareId,
      commentsPausedAt,
    ]);
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: paused ? "share.comments_paused" : "share.comments_resumed",
        target: { type: "project", id: projectId },
        fields: ["commentsPaused"],
      },
      now,
    );
    return done(linkReviewState({ ...controls, commentsPausedAt }, signOff, now));
  });
}

/**
 * Reopens a live project's finished review (D22): marks its open sign-off
 * reopened by the actor, resumes paused comments, and extends the window by
 * `extend` when given, in one transaction with one audit entry
 * (`share.review_reopened`: `signOff`, with `commentsPaused` when it resumed
 * and `reviewEndsAt` with how much when it extended). The sign-off stays in
 * the project's history. When the window has closed too, an extension is
 * required (`needs-extension`), so a reopened review always takes comments;
 * on a link without a limit `extend` is ignored. Refused (`not-signed-off`)
 * when nobody has finished it, or someone reopened it first.
 */
export async function reopenReview(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  extend: Extension | undefined,
  now: number,
): Promise<QueryResult<ReopenedState>> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const link = await lockedControls(tx, workspaceId, projectId);
    if (!link) return refuse("not-found");
    const { controls, signOff } = link;
    if (!signOff) return refuse("not-signed-off");
    const endsAt = reviewWindowState(controls).reviewEndsAt;
    if (reviewClosed(endsAt, now) && !extend) return refuse("needs-extension");
    const extendBy = endsAt === null ? undefined : extend;
    const extendedUntil =
      endsAt !== null && extendBy
        ? extendedDeadline(endsAt, now, extendBy)
        : controls.extendedUntil;
    const resumed = controls.commentsPausedAt !== null;
    await tx.query(
      "UPDATE review_signoffs SET reopened_at = $2, reopened_by_user_id = $3 WHERE id = $1",
      [signOff.id, toDate(now), actor.userId],
    );
    await tx.query(
      "UPDATE squint_shares SET comments_paused_at = NULL, review_ends_at = $2 WHERE id = $1",
      [link.shareId, extendedUntil],
    );
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "share.review_reopened",
        target: { type: "project", id: projectId },
        fields: [
          "signOff",
          ...(resumed ? ["commentsPaused"] : []),
          ...(extendBy ? ["reviewEndsAt"] : []),
        ],
        ...(extendBy ? { meta: { extendBy } } : {}),
      },
      now,
    );
    const reopened = { ...controls, extendedUntil, commentsPausedAt: null };
    return done({ ...linkReviewState(reopened, null, now), resumed });
  });
}

interface HistoryRow {
  id: string;
  signer_name: string;
  note: string | null;
  comment_count: number | string;
  open_count: number | string;
  signed_at: Date;
  reopened_at: Date | null;
  reopened_by: string | null;
  current_link: boolean;
}

/** How many earlier sign-offs `signOffHistory` lists at most. */
export const SIGN_OFF_HISTORY_LIMIT = 5;

/**
 * A live project's earlier client sign-offs, newest first, at most
 * `SIGN_OFF_HISTORY_LIMIT` (D42): from any of its links, revoked ones
 * included, never the current link's open one (`signOffCount` counts the
 * same, plus that one). Who reopened each is named while they're still a
 * member. Empty without any; null for a project that isn't live here.
 */
export async function signOffHistory(
  db: Queryable,
  workspaceId: string,
  projectId: string,
): Promise<SignOffHistoryEntry[] | null> {
  const { rows: project } = await db.query(
    "SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL",
    [workspaceId, projectId],
  );
  if (project.length === 0) return null;
  const { rows } = await db.query<HistoryRow>(
    `SELECT signoff.id, signoff.signer_name, signoff.note, signoff.comment_count,
       signoff.open_count, signoff.signed_at, signoff.reopened_at,
       COALESCE(NULLIF(btrim(reopener.name), ''), reopener.email) AS reopened_by,
       COALESCE(signoff.share_id = link.share_id, false) AS current_link
     FROM review_signoffs AS signoff
     LEFT JOIN project_share_links AS link
       ON link.workspace_id = signoff.workspace_id AND link.project_id = signoff.project_id
     LEFT JOIN memberships AS member
       ON member.workspace_id = signoff.workspace_id
       AND member.user_id = signoff.reopened_by_user_id
     LEFT JOIN users AS reopener ON reopener.id = member.user_id AND reopener.deleted_at IS NULL
     WHERE signoff.workspace_id = $1 AND signoff.project_id = $2
       AND NOT (signoff.reopened_at IS NULL AND signoff.share_id IS NOT NULL
         AND signoff.share_id IS NOT DISTINCT FROM link.share_id)
     ORDER BY signoff.signed_at DESC, signoff.id
     LIMIT $3`,
    [workspaceId, projectId, SIGN_OFF_HISTORY_LIMIT],
  );
  return rows.map((row) => ({
    ...toSignOff(row),
    reopenedAt: toMsOrNull(row.reopened_at),
    reopenedBy: row.reopened_by,
    currentLink: row.current_link,
  }));
}

/**
 * Sets, changes or (with null) removes the password guests of a live
 * project's review link must enter, and records who did it (never the
 * password or its hash). Any new password, even the same one again, voids
 * every guest pass issued before it (`guest-pass.ts`), as removing it does.
 * Only a workspace's link has one. Null without a link.
 */
export async function changeSharePassword(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  password: string | null,
  now: number,
): Promise<SharePasswordState | null> {
  const { workspaceId } = actor;
  // Hashed before the transaction: Argon2 takes a while and needs no lock.
  const hash = password === null ? null : await hashPassword(password);
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ password_set_at: Date | null }>(
      `UPDATE squint_shares AS share SET password_hash = $3, password_set_at = $4
       FROM project_share_links AS link
       JOIN projects AS project
         ON project.workspace_id = link.workspace_id AND project.id = link.project_id
       WHERE share.id = link.share_id AND link.workspace_id = $1 AND link.project_id = $2
         AND project.deleted_at IS NULL
       RETURNING share.password_set_at`,
      [workspaceId, projectId, hash, hash === null ? null : toDate(now)],
    );
    const row = rows[0];
    if (!row) return null;
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: hash === null ? "share.password_removed" : "share.password_set",
        target: { type: "project", id: projectId },
        fields: ["password"],
      },
      now,
    );
    return passwordState(row.password_set_at);
  });
}

/** The ids of every share of a project of the workspace (linked or not), to revoke them. */
export async function projectShareIds(
  db: Queryable,
  workspaceId: string,
  projectId: string,
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM squint_shares WHERE workspace_id = $1 AND project_id = $2",
    [workspaceId, projectId],
  );
  return rows.map((row) => row.id);
}

/**
 * What a guest's comment says on the project's review link: the link is the
 * authority for a client's words (4.12), so the workspace copies these from
 * here, never from the browser. `editedAt` is when the guest last changed
 * the words there (epoch ms), or null. `live` is where on the live site the
 * guest placed it, or null for a comment that isn't there (and for any the
 * link kept before guests could place one).
 */
export interface GuestComment {
  body: string;
  author: string;
  x: number;
  y: number;
  /** When the guest posted it (epoch ms), as the server stamped it there. */
  createdAt: number;
  editedAt: number | null;
  /** The browser they posted from, as the link recorded it; null when it didn't (before 052). */
  clientInfo: ClientInfo | null;
  live: CommentLive | null;
}

interface GuestCommentRow {
  data: Partial<Record<keyof GuestComment, unknown>>;
  client_info: unknown;
}

const finite = (value: unknown): number | null => {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isFinite(number) ? number : null;
};

/** A comment's place on the live site as the link holds it, checked again; null without one. */
function liveOf(value: unknown): CommentLive | null {
  if (value === undefined || value === null) return null;
  const parsed = commentLiveSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The guest's comment `commentId` on the review link of the workspace's
 * project, as the link holds it: the only comments a member may save as a
 * guest's (without an author account), so nobody can pass their own, or
 * another member's, off as one. Null when a guest didn't post it there (or
 * it's still being posted).
 */
export async function findGuestComment(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  commentId: string,
): Promise<GuestComment | null> {
  const { rows } = await db.query<GuestCommentRow>(
    `SELECT comment.data, comment.client_info FROM project_share_links AS link
     JOIN squint_share_comments AS comment ON comment.share_id = link.share_id
     WHERE link.workspace_id = $1 AND link.project_id = $2
       AND comment.id = $3 AND comment.origin = 'client' AND NOT comment.pending`,
    [workspaceId, projectId, commentId],
  );
  const [row] = rows;
  const data = row?.data;
  const [x, y, createdAt] = [finite(data?.x), finite(data?.y), finite(data?.createdAt)];
  if (!data || typeof data.body !== "string" || typeof data.author !== "string") return null;
  if (x === null || y === null || createdAt === null) return null;
  const { body, author } = data;
  const clientInfo = parseClientInfo(row?.client_info);
  const live = liveOf(data.live);
  return { body, author, x, y, createdAt, editedAt: finite(data.editedAt), clientInfo, live };
}

/**
 * What a guest's reply says on the project's review link: as for comments,
 * the workspace copies a client's words from here, never from the browser.
 */
export interface GuestReply {
  body: string;
  author: string;
  /** When the guest posted it (epoch ms), as the server stamped it there. */
  createdAt: number;
  /** The browser they posted from, as the link recorded it; null when it didn't. */
  clientInfo: ClientInfo | null;
}

/**
 * The guest's reply `replyId` to comment `commentId` on the review link of
 * the workspace's project, as the link holds it: the only replies a member
 * may save as a guest's, as `findGuestComment` for comments. Null when a
 * guest didn't post it there, under that comment.
 */
export async function findGuestReply(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  commentId: string,
  replyId: string,
): Promise<GuestReply | null> {
  const { rows } = await db.query<GuestCommentRow>(
    `SELECT reply.data, reply.client_info FROM project_share_links AS link
     JOIN squint_share_replies AS reply ON reply.share_id = link.share_id
     WHERE link.workspace_id = $1 AND link.project_id = $2
       AND reply.comment_id = $3 AND reply.id = $4 AND reply.origin = 'client'`,
    [workspaceId, projectId, commentId, replyId],
  );
  const [row] = rows;
  const data = row?.data;
  const createdAt = finite(data?.createdAt);
  if (!data || typeof data.body !== "string" || typeof data.author !== "string") return null;
  if (createdAt === null) return null;
  const { body, author } = data;
  return { body, author, createdAt, clientInfo: parseClientInfo(row?.client_info) };
}

/**
 * Discards the files of blob rows a committed change took off a review link
 * (a comment gone team only: its crop). Best effort, as every discard.
 */
export async function discardLinkFiles(locations: readonly BlobLocation[]): Promise<void> {
  if (locations.length === 0) return;
  const { blobs } = await shareServices();
  await blobs.discard(locations);
}

/** The id of the share linked to the workspace's live project, or null without one. */
export async function linkedShareId(
  db: Queryable,
  workspaceId: string,
  projectId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ share_id: string }>(
    `SELECT link.share_id FROM project_share_links AS link
     JOIN projects AS project
       ON project.workspace_id = link.workspace_id AND project.id = link.project_id
     WHERE link.workspace_id = $1 AND link.project_id = $2 AND project.deleted_at IS NULL`,
    [workspaceId, projectId],
  );
  return rows[0]?.share_id ?? null;
}
