import { toSignOff } from "./sign-offs";
import type { SharedProject, ShareRecord } from "./types";

/**
 * How a share's row is read, and which shares answer a guest: shared by the share store
 * (`postgres-store.ts`) and the folder link's entry rule (`folder-entries.ts`).
 */

export interface ShareRow {
  id: string;
  token_hash: string;
  owner_key_hash: string;
  project: SharedProject;
  created_at: string | number;
  updated_at: string | number;
  /** Null on a workspace's share, which only goes when revoked or with its project. */
  expires_at: string | number | null;
  /** Null: no limit (035). */
  review_window_hours: number | null;
  /** Both null on an open link (036). */
  password_hash: string | null;
  password_set_at: Date | string | null;
  /** Null without a name (038). */
  client_name: string | null;
  /** Null on an anonymous share (022). */
  workspace_id: string | null;
  /** Both null on a link never extended or paused (058). */
  review_ends_at: string | number | null;
  comments_paused_at: string | number | null;
  /** The open sign-off's (059), all null while the link has none. */
  signoff_id: string | null;
  signoff_name: string | null;
  signoff_note: string | null;
  signoff_comments: string | number | null;
  signoff_open: string | number | null;
  signoff_at: Date | string | null;
}

export const SHARE_COLUMNS =
  "id, token_hash, owner_key_hash, project, created_at, updated_at, expires_at, review_window_hours";

/**
 * What a read selects, from `READ_FROM`: a new share has no password, client
 * name or workspace, so `create` writes none of them; and its open sign-off.
 */
export const READ_COLUMNS = `${[
  ...SHARE_COLUMNS.split(", "),
  "password_hash",
  "password_set_at",
  "client_name",
  "workspace_id",
  "review_ends_at",
  "comments_paused_at",
]
  .map((column) => `squint_shares.${column}`)
  .join(", ")},
  signoff.id AS signoff_id, signoff.signer_name AS signoff_name, signoff.note AS signoff_note,
  signoff.comment_count AS signoff_comments, signoff.open_count AS signoff_open,
  signoff.signed_at AS signoff_at`;

/** The share with its open sign-off (059), when it has one: what `closure` needs. */
export const READ_FROM = `squint_shares LEFT JOIN review_signoffs AS signoff
  ON signoff.share_id = squint_shares.id AND signoff.reopened_at IS NULL`;

/** The share's workspace project is in the trash (024) or archived (015). */
const PROJECT_CLOSED = `EXISTS (
  SELECT 1 FROM projects AS project
  WHERE project.id = squint_shares.project_id
    AND project.workspace_id = squint_shares.workspace_id
    AND (project.deleted_at IS NOT NULL OR project.archived_at IS NOT NULL)
)`;

/** The share's workspace is archived (009) or waiting to be deleted (033). */
const WORKSPACE_CLOSED = `EXISTS (
  SELECT 1 FROM workspaces AS closed
  WHERE closed.id = squint_shares.workspace_id
    AND (closed.archived_at IS NOT NULL OR closed.delete_after IS NOT NULL)
)`;

/** The share's workspace is suspended by the Squint admin (046). */
const WORKSPACE_SUSPENDED = `EXISTS (
  SELECT 1 FROM workspaces AS suspended
  WHERE suspended.id = squint_shares.workspace_id AND suspended.suspended_at IS NOT NULL
)`;

/**
 * A share answers like a revoked one while its workspace project is in the
 * trash or archived, or its workspace is archived, waiting to be deleted or
 * suspended, until that's undone. Anonymous shares have none of these. A
 * condition on `squint_shares`, for any query that must agree with the share
 * routes on which shares answer (the admin panel's count of live links).
 */
export const SHARE_ANSWERS = `NOT ${PROJECT_CLOSED} AND NOT ${WORKSPACE_CLOSED} AND NOT ${WORKSPACE_SUSPENDED}`;

/**
 * A share that would answer but for its workspace's suspension: paused, so a
 * guest is told the review isn't available right now rather than that the
 * link is gone (`pausedByTokenHash`).
 */
export const SHARE_PAUSED = `NOT ${PROJECT_CLOSED} AND NOT ${WORKSPACE_CLOSED} AND ${WORKSPACE_SUSPENDED}`;

export function toRecord(row: ShareRow): ShareRecord {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    ownerKeyHash: row.owner_key_hash,
    project: row.project,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    reviewWindowHours: row.review_window_hours === null ? null : Number(row.review_window_hours),
    password:
      row.password_hash && row.password_set_at
        ? { hash: row.password_hash, setAt: new Date(row.password_set_at).getTime() }
        : null,
    clientName: row.client_name ?? null,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.review_ends_at === null || row.review_ends_at === undefined
      ? {}
      : { extendedUntil: Number(row.review_ends_at) }),
    ...(row.comments_paused_at === null || row.comments_paused_at === undefined
      ? {}
      : { commentsPausedAt: Number(row.comments_paused_at) }),
    ...(row.signoff_id ? { signOff: signOffOf(row) } : {}),
  };
}

/** The open sign-off `READ_COLUMNS` joined in, on a row that has one. */
function signOffOf(row: ShareRow) {
  return toSignOff({
    id: row.signoff_id ?? "",
    signer_name: row.signoff_name ?? "",
    note: row.signoff_note,
    comment_count: row.signoff_comments ?? 0,
    open_count: row.signoff_open ?? 0,
    signed_at: row.signoff_at ?? new Date(0),
  });
}
