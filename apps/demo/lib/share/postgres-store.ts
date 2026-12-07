import type { ClientInfo } from "../client-info/schema";
import type { Database } from "../db/database";
import { notifyEnabled } from "../notify/notify-enabled";
import { enqueueFrom } from "../notify/outbox";
import { brandColor, SQUINT_BRAND } from "./brand";
import { postgresFolderReads } from "./folder-entries";
import type { Queryable } from "./migrate";
import { lockShare } from "./share-lock";
import { sameShareKey, SHARE_PERSON_KEY, shareAvatarVersion, sharePersonKey } from "./share-people";
import {
  READ_COLUMNS,
  READ_FROM,
  SHARE_ANSWERS,
  SHARE_COLUMNS,
  SHARE_PAUSED,
  toRecord,
  type ShareRow,
} from "./share-sql";
import { signOffLink } from "./sign-offs";
import type { ShareStore } from "./store";
import { hashesMatch } from "./tokens";
import type {
  BlobLocation,
  Origin,
  Sequenced,
  SharedComment,
  SharedReply,
  SharedSnapshot,
  StoredBlob,
  TeamAvatar,
  TeamOnlyIds,
} from "./types";

export { SHARE_ANSWERS } from "./share-sql";

interface ItemRow<T> {
  data: T;
  origin: Origin;
  seq: string | number;
  crop_key?: string | null;
  edit_seq?: string | number | null;
  client_info?: ClientInfo | null;
}

interface BlobRow {
  key: string;
  content_type: string;
  size: number;
  bytes: Uint8Array | null;
  blob_url: string | null;
}

/**
 * The share's workspace and its logo row, when the logo is stored where a
 * workspace's logo goes (`ws/<workspaceId>/brand/logo/…`, no project): a key
 * pointing anywhere else, such as at a project's page, is no logo.
 */
const BRAND_FROM = `squint_shares
  JOIN workspaces AS workspace ON workspace.id = squint_shares.workspace_id
  LEFT JOIN workspace_blobs AS logo
    ON logo.workspace_id = workspace.id AND logo.key = workspace.logo_blob_key
    AND logo.project_id IS NULL
    AND starts_with(logo.key, 'ws/' || workspace.id::text || '/brand/logo/')`;

interface BrandRow {
  name: string;
  brand_color: string | null;
  logo_key: string | null;
}

/**
 * A user's avatar row, only where the user's avatar goes
 * (`user/<userId>/avatar/…`), as `lib/account/avatar.ts` reads it.
 */
const AVATAR_JOIN = (user: string) => `user_blobs AS avatar
    ON avatar.user_id = ${user}.id AND avatar.key = ${user}.avatar_blob_key
    AND starts_with(avatar.key, 'user/' || ${user}.id::text || '/avatar/')`;

/**
 * The author of `post` (a workspace comment or reply) while they're still an
 * active member of the share's workspace, and their avatar's key when they have one.
 */
const TEAM_AUTHOR = (post: string) => `LEFT JOIN memberships AS member
    ON member.workspace_id = squint_shares.workspace_id
    AND member.user_id = ${post}.author_user_id
  LEFT JOIN users AS author ON author.id = member.user_id AND author.deleted_at IS NULL
  LEFT JOIN ${AVATAR_JOIN("author")}`;

/**
 * Each comment the owner pushed whose workspace comment (same project, same
 * id) is a team one, with its author (`TEAM_AUTHOR`).
 */
const TEAM_COMMENTS = `squint_shares
  JOIN squint_share_comments AS shared
    ON shared.share_id = squint_shares.id AND shared.origin = 'owner' AND NOT shared.pending
  JOIN comments AS comment
    ON comment.project_id = squint_shares.project_id AND comment.id = shared.id
    AND comment.origin = 'team'
  ${TEAM_AUTHOR("comment")}`;

/**
 * `TEAM_COMMENTS` for replies: each reply the owner pushed whose workspace
 * reply (same project, same id, under the same comment) is a team one.
 */
const TEAM_REPLIES = `squint_shares
  JOIN squint_share_replies AS shared
    ON shared.share_id = squint_shares.id AND shared.origin = 'owner'
  JOIN comment_replies AS reply
    ON reply.project_id = squint_shares.project_id AND reply.id = shared.id
    AND reply.comment_id = shared.comment_id AND reply.origin = 'team'
  ${TEAM_AUTHOR("reply")}`;

/**
 * Whether the link's `shared` comment or reply is the workspace's `item` (same project, same id).
 * Ids are made in browsers, so the id alone proves nothing. An owner row was pushed from the
 * workspace item it copies, and guests can't write one: the id is enough there, whatever the
 * item's origin (a replacement link pushes an earlier link's guest comments as owner rows). A
 * guest's row needs a guest's item made at the same moment: the workspace copies `createdAt`
 * from the link when it saves one, and `extract` is exact to the ms (numeric, PG14+).
 */
const SAME_ITEM = (shared: string, item: string) => `(${shared}.origin = 'owner'
    OR (${shared}.origin = 'client' AND ${item}.origin = 'client'
      AND CASE WHEN jsonb_typeof(${shared}.data->'createdAt') = 'number'
        THEN floor(extract(epoch FROM ${item}.created_at) * 1000)
          = (${shared}.data->>'createdAt')::numeric
        ELSE false END))`;

/**
 * Which workspace comment or reply each link target is, as rows of (`share_id`, `project_id`,
 * `comment_id`, `reply_id`): `reply_id` null for a comment. A link comment matches the
 * workspace comment with its id when `SAME_ITEM` says so; a link reply matches the workspace
 * reply with its id under the same comment when the reply and its comment both match.
 * Team-only comments and replies match nothing, so nothing of theirs ever reaches a link.
 * Comment reactions read through it both ways: the mirror copies a link's guest reactions only
 * onto what it matches, and a guest's view shows the workspace's reactions only on what it
 * matches.
 */
export const LINK_TARGET = `(
  SELECT link.id AS share_id, link.project_id, comment.id AS comment_id, NULL::text AS reply_id
  FROM squint_shares AS link
  JOIN squint_share_comments AS shared ON shared.share_id = link.id AND NOT shared.pending
  JOIN comments AS comment
    ON comment.project_id = link.project_id AND comment.id = shared.id AND NOT comment.team_only
  WHERE ${SAME_ITEM("shared", "comment")}
  UNION ALL
  SELECT link.id, link.project_id, comment.id, reply.id
  FROM squint_shares AS link
  JOIN squint_share_replies AS shared ON shared.share_id = link.id
  JOIN squint_share_comments AS parent
    ON parent.share_id = link.id AND parent.id = shared.comment_id AND NOT parent.pending
  JOIN comments AS comment
    ON comment.project_id = link.project_id AND comment.id = parent.id AND NOT comment.team_only
  JOIN comment_replies AS reply
    ON reply.project_id = link.project_id AND reply.id = shared.id
    AND reply.comment_id = comment.id AND NOT reply.team_only
  WHERE ${SAME_ITEM("parent", "comment")} AND ${SAME_ITEM("shared", "reply")}
)`;

interface TeamPostRow {
  post_id: string;
  /** Null once the author has left, and null with `avatar_key` without a photo. */
  user_id: string | null;
  avatar_key: string | null;
}

interface MemberAvatarRow extends BlobRow {
  user_id: string;
}

function toSequenced<T>(row: ItemRow<T>): Sequenced<T> {
  return {
    item: row.data,
    origin: row.origin,
    seq: Number(row.seq),
    ...(row.crop_key ? { cropKey: row.crop_key } : {}),
    ...(row.edit_seq !== null && row.edit_seq !== undefined
      ? { editSeq: Number(row.edit_seq) }
      : {}),
    ...(row.client_info ? { clientInfo: row.client_info } : {}),
  };
}

function toLocation(row: Pick<BlobRow, "bytes" | "blob_url">): BlobLocation {
  return row.blob_url
    ? { kind: "vercel", url: row.blob_url }
    : { kind: "inline", bytes: new Uint8Array(row.bytes ?? []) };
}

function toStoredBlob(row: BlobRow): StoredBlob {
  return {
    key: row.key,
    contentType: row.content_type,
    size: Number(row.size),
    location: toLocation(row),
  };
}

/** Upsert that keeps an existing row's origin and seq, only replacing its data. */
const upsertSql = (table: string) => `INSERT INTO ${table} (share_id, id, data, origin)
  VALUES ($1, $2, $3::jsonb, $4)
  ON CONFLICT (share_id, id) DO UPDATE SET data = EXCLUDED.data`;

/**
 * `upsertSql` for comments, except that a client's row only takes where its
 * pin is: the pushed `pageId` (4.12), when there's one, `x` and `y`, and
 * `crop.pin` once the team has moved it (D45), onto the crop it already has;
 * `priority` (D26): the team's, so a push without one clears it; and the
 * later `updatedAt`, so the row then reads as pushed and the next push sends
 * it no more. Its words, edits, status and crop region stay the client's. A guest's edit
 * (`editClientComment`) updates the row from what it holds too, so whichever
 * commits second keeps the other's fields.
 */
const UPSERT_COMMENT = `INSERT INTO squint_share_comments AS t (share_id, id, data, origin)
  VALUES ($1, $2, $3::jsonb, $4)
  ON CONFLICT (share_id, id) DO UPDATE SET data = CASE
    WHEN t.origin = 'client'
      THEN (t.data - 'priority') || jsonb_strip_nulls(jsonb_build_object(
        'pageId', EXCLUDED.data->'pageId', 'priority', EXCLUDED.data->'priority',
        'x', EXCLUDED.data->'x', 'y', EXCLUDED.data->'y',
        'updatedAt', to_jsonb(GREATEST((t.data->>'updatedAt')::bigint,
          (EXCLUDED.data->>'updatedAt')::bigint))))
        || CASE WHEN t.data ? 'crop' AND EXCLUDED.data->'crop' ? 'pin'
             THEN jsonb_build_object('crop',
               (t.data->'crop') || jsonb_build_object('pin', EXCLUDED.data->'crop'->'pin'))
             ELSE '{}'::jsonb END
    ELSE EXCLUDED.data
  END`;

/**
 * The owner's reply, only under a visible comment of the link: an owner's row
 * takes it whole; a client's row, or a reply that would move to another
 * comment, stays as it is.
 */
const UPSERT_REPLY = `INSERT INTO squint_share_replies AS t (share_id, comment_id, id, data, origin)
  SELECT $1, $2, $3, $4::jsonb, 'owner'
  WHERE EXISTS (
    SELECT 1 FROM squint_share_comments
    WHERE share_id = $1 AND id = $2 AND NOT pending
  )
  ON CONFLICT (share_id, id) DO UPDATE SET data = EXCLUDED.data
    WHERE t.origin = 'owner' AND t.comment_id = EXCLUDED.comment_id`;

/**
 * A client's reply, only under a visible, active comment of the link, while
 * the link has fewer than $6 replies and the comment fewer than $7: the
 * parent and the counts are read in the same statement as the insert.
 */
const ADD_CLIENT_REPLY = `WITH parent AS (
    SELECT 1 FROM squint_share_comments
    WHERE share_id = $1 AND id = $2 AND NOT pending AND data->>'status' = 'active'
  ), counts AS (
    SELECT count(*) AS link, count(*) FILTER (WHERE comment_id = $2) AS thread
    FROM squint_share_replies WHERE share_id = $1
  ), added AS (
    INSERT INTO squint_share_replies (share_id, comment_id, id, data, origin, client_info)
    SELECT $1, $2, $3, $4::jsonb, 'client', $5::jsonb FROM parent, counts
    WHERE counts.link < $6 AND counts.thread < $7
    ON CONFLICT (share_id, id) DO NOTHING RETURNING share_id, id, origin
  ), queued AS (${enqueueFrom("added", "reply", "$8")})
  SELECT id FROM added`;

/**
 * A comment's insert (pending under a claim when it has one), with its
 * outbox row when it's a client's visible from the start (no crop) and $10
 * (notify). A pending insert never enqueues: its confirm does.
 */
const INSERT_COMMENT = `WITH added AS (
    INSERT INTO squint_share_comments
      (share_id, id, data, origin, pending, claim, crop_key, edit_key_hash, client_info)
    VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9::jsonb)
    ON CONFLICT (share_id, id) DO NOTHING RETURNING share_id, id, origin, pending
  ), queued AS (${enqueueFrom("added", "comment", "$10")})
  SELECT id FROM added`;

/**
 * Makes a pending comment visible under its claim, with a fresh seq, and its
 * outbox row when it's a client's and $4 (notify).
 */
const CONFIRM_COMMENT = `WITH confirmed AS (
    UPDATE squint_share_comments SET pending = false, seq = nextval('squint_share_seq')
    WHERE share_id = $1 AND id = $2 AND pending AND claim = $3
    RETURNING share_id, id, origin, pending
  ), queued AS (${enqueueFrom("confirmed", "comment", "$4")})
  SELECT id FROM confirmed`;

/** Why `ADD_CLIENT_REPLY` inserted nothing: the id taken, and the comment's status if visible. */
const CLIENT_REPLY_REFUSAL = `SELECT
    EXISTS (SELECT 1 FROM squint_share_replies WHERE share_id = $1 AND id = $3) AS taken,
    (SELECT data->>'status' FROM squint_share_comments
     WHERE share_id = $1 AND id = $2 AND NOT pending) AS status`;

/** A visible client comment, by share and id. */
const CLIENT_ROW = "share_id = $1 AND id = $2 AND origin = 'client' AND NOT pending";

/**
 * What the share's project keeps to its team (057): its team-only comments,
 * and the replies that are team only or under one, through the share's
 * project. A share without one matches nothing.
 */
const TEAM_ONLY_IDS = `SELECT 'comment' AS kind, comment.id FROM squint_shares AS share
    JOIN comments AS comment ON comment.project_id = share.project_id
    WHERE share.id = $1 AND comment.team_only
  UNION ALL
  SELECT 'reply' AS kind, reply.id FROM squint_shares AS share
    JOIN comment_replies AS reply ON reply.project_id = share.project_id
    JOIN comments AS parent ON parent.project_id = reply.project_id AND parent.id = reply.comment_id
    WHERE share.id = $1 AND (reply.team_only OR parent.team_only)`;

/**
 * A reply's comment deleted between the statement's check and its insert:
 * the foreign key refuses the row, which is the same as finding no comment.
 */
const isForeignKeyViolation = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === "23503";

/**
 * Runs a reply insert; null when its comment went while it ran
 * (`isForeignKeyViolation`). Inside a transaction (`inTransaction`) it runs
 * under a savepoint, so that refusal doesn't abort the rest (I1): a push
 * holding the share's lock still commits everything else.
 */
async function unlessCommentGone<T>(
  db: Queryable,
  inTransaction: boolean,
  insert: () => Promise<T>,
): Promise<T | null> {
  if (inTransaction) await db.query("SAVEPOINT squint_reply");
  try {
    const result = await insert();
    if (inTransaction) await db.query("RELEASE SAVEPOINT squint_reply");
    return result;
  } catch (error) {
    if (!isForeignKeyViolation(error)) throw error;
    if (inTransaction) await db.query("ROLLBACK TO SAVEPOINT squint_reply");
    return null;
  }
}

const canTransact = (db: Queryable | Database): db is Database =>
  typeof (db as Partial<Database>).transaction === "function";

export interface PostgresStoreOptions {
  /**
   * Whether a client's comment, reply or sign-off becoming visible writes its
   * outbox row for client activity emails, asked at each write;
   * `notifyEnabled` by default.
   */
  notify?: () => boolean;
}

/**
 * Shares in Postgres. Call `migrate()` on the pool first (see `server.ts`).
 * `withShareLock` opens a transaction over a `Database`; over a plain
 * `Queryable` it needs `inTransaction`, set by whoever knows `db` is a
 * transaction already (a route's own, as attaching a share hands over), and
 * refuses otherwise. Each reply insert of an `inTransaction` store runs under
 * a savepoint (`unlessCommentGone`).
 */
export function createPostgresStore(
  db: Queryable | Database,
  inTransaction = false,
  options: PostgresStoreOptions = {},
): ShareStore {
  const notify = options.notify ?? (() => notifyEnabled());
  const bound = (tx: Queryable) => createPostgresStore(tx, true, options);
  const one = async (where: string, value: string) => {
    const { rows } = await db.query<ShareRow>(
      `SELECT ${READ_COLUMNS} FROM ${READ_FROM}
       WHERE squint_shares.${where} = $1 AND ${SHARE_ANSWERS}`,
      [value],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  };
  const list = async <T>(table: string, id: string, filter = "", extra = "") => {
    const { rows } = await db.query<ItemRow<T>>(
      `SELECT data, origin, seq${extra} FROM ${table} WHERE share_id = $1 ${filter} ORDER BY seq`,
      [id],
    );
    return rows.map(toSequenced);
  };
  /** `TEAM_COMMENTS` or `TEAM_REPLIES` as a map of each post to its author's avatar on the link. */
  const teamOf = async (id: string, from: string) => {
    const { rows } = await db.query<TeamPostRow>(
      `SELECT shared.id AS post_id, author.id AS user_id, avatar.key AS avatar_key
       FROM ${from} WHERE squint_shares.id = $1 AND ${SHARE_ANSWERS}`,
      [id],
    );
    return new Map<string, TeamAvatar | null>(
      rows.map((row) => [
        row.post_id,
        row.user_id && row.avatar_key
          ? {
              key: sharePersonKey(id, row.user_id),
              version: shareAvatarVersion(id, row.avatar_key),
            }
          : null,
      ]),
    );
  };
  const locations = async (id: string, keys?: readonly string[]) => {
    const { rows } = await db.query<BlobRow>(
      keys
        ? "SELECT bytes, blob_url FROM squint_share_blobs WHERE share_id = $1 AND key = ANY($2)"
        : "SELECT bytes, blob_url FROM squint_share_blobs WHERE share_id = $1",
      keys ? [id, [...keys]] : [id],
    );
    return rows.map(toLocation);
  };

  return {
    ...postgresFolderReads(db),
    async create(record) {
      await db.query(
        `INSERT INTO squint_shares (${SHARE_COLUMNS})
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
        [
          record.id,
          record.tokenHash,
          record.ownerKeyHash,
          JSON.stringify(record.project),
          record.createdAt,
          record.updatedAt,
          record.expiresAt,
          record.reviewWindowHours,
        ],
      );
    },
    byId: (id) => one("id", id),
    byTokenHash: (tokenHash) => one("token_hash", tokenHash),
    async pausedByTokenHash(tokenHash) {
      const { rows } = await db.query<ShareRow>(
        `SELECT ${READ_COLUMNS} FROM ${READ_FROM}
         WHERE squint_shares.token_hash = $1 AND ${SHARE_PAUSED}`,
        [tokenHash],
      );
      return rows[0] ? toRecord(rows[0]) : null;
    },
    async exists(id) {
      const { rows } = await db.query("SELECT 1 FROM squint_shares WHERE id = $1", [id]);
      return rows.length === 1;
    },
    async setProject(id, project, at, expiresAt) {
      // A share moved into a workspace since the caller read it keeps no deletion date.
      await db.query(
        `UPDATE squint_shares SET project = $2::jsonb, updated_at = $3,
           expires_at = CASE WHEN workspace_id IS NULL THEN $4::bigint END
         WHERE id = $1`,
        [id, JSON.stringify(project), at, expiresAt],
      );
    },
    async remove(id) {
      const found = await locations(id);
      await db.query("DELETE FROM squint_shares WHERE id = $1", [id]);
      return found;
    },
    async expiredIds(now, limit) {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM squint_shares WHERE workspace_id IS NULL AND expires_at <= $1
         ORDER BY expires_at, id LIMIT $2`,
        [now, limit],
      );
      return rows.map((row) => row.id);
    },
    async brandOf(id) {
      const { rows } = await db.query<BrandRow>(
        `SELECT workspace.name, workspace.brand_color, logo.key AS logo_key
         FROM ${BRAND_FROM} WHERE squint_shares.id = $1 AND ${SHARE_ANSWERS}`,
        [id],
      );
      const row = rows[0];
      if (!row) return SQUINT_BRAND;
      return {
        custom: true,
        name: row.name,
        color: brandColor(row.brand_color),
        logoKey: row.logo_key,
      };
    },
    async brandLogo(id) {
      const { rows } = await db.query<BlobRow>(
        `SELECT logo.key, logo.content_type, logo.size, logo.bytes, logo.blob_url
         FROM ${BRAND_FROM}
         WHERE squint_shares.id = $1 AND logo.key IS NOT NULL AND ${SHARE_ANSWERS}`,
        [id],
      );
      return rows[0] ? toStoredBlob(rows[0]) : null;
    },
    teamAuthors: (id) => teamOf(id, TEAM_COMMENTS),
    teamReplyAuthors: (id) => teamOf(id, TEAM_REPLIES),
    async teamAvatar(id, key) {
      if (!SHARE_PERSON_KEY.test(key)) return null;
      // One HMAC per member with a photo: a handful at most.
      const { rows } = await db.query<MemberAvatarRow>(
        `SELECT member.user_id, avatar.key, avatar.content_type, avatar.size, avatar.bytes,
           avatar.blob_url
         FROM squint_shares
         JOIN memberships AS member ON member.workspace_id = squint_shares.workspace_id
         JOIN users AS account ON account.id = member.user_id AND account.deleted_at IS NULL
         JOIN ${AVATAR_JOIN("account")}
         WHERE squint_shares.id = $1 AND ${SHARE_ANSWERS}`,
        [id],
      );
      const row = rows.find((entry) => sameShareKey(key, sharePersonKey(id, entry.user_id)));
      return row ? { blob: toStoredBlob(row), version: shareAvatarVersion(id, row.key) } : null;
    },
    snapshots: (id, options) =>
      list<SharedSnapshot>(
        "squint_share_snapshots",
        id,
        options?.includePending ? "" : "AND NOT pending",
      ),
    comments: (id, options) =>
      list<SharedComment>(
        "squint_share_comments",
        id,
        options?.includePending ? "" : "AND NOT pending",
        ", crop_key, edit_seq, client_info",
      ),
    async upsertSnapshot(id, snapshot, origin) {
      await db.query(upsertSql("squint_share_snapshots"), [
        id,
        snapshot.id,
        JSON.stringify(snapshot),
        origin,
      ]);
    },
    async upsertComment(id, comment, origin) {
      await db.query(UPSERT_COMMENT, [id, comment.id, JSON.stringify(comment), origin]);
    },
    async insertPendingSnapshot(id, snapshot) {
      await db.query(
        `INSERT INTO squint_share_snapshots (share_id, id, data, origin, pending)
         VALUES ($1, $2, $3::jsonb, 'client', true) ON CONFLICT (share_id, id) DO NOTHING`,
        [id, snapshot.id, JSON.stringify(snapshot)],
      );
    },
    async confirmSnapshot(id, snapshotId) {
      const { rows } = await db.query(
        `UPDATE squint_share_snapshots SET pending = false, seq = nextval('squint_share_seq')
         WHERE share_id = $1 AND id = $2 AND pending RETURNING id`,
        [id, snapshotId],
      );
      return rows.length === 1;
    },
    async deleteStalePendingSnapshots(id, cutoff) {
      const { rows } = await db.query<{ id: string }>(
        `DELETE FROM squint_share_snapshots
         WHERE share_id = $1 AND pending AND (data->>'createdAt')::bigint < $2
         RETURNING id`,
        [id, cutoff],
      );
      return rows.map((row) => row.id);
    },
    async insertComment(id, comment, origin, claim, editKeyHash, clientInfo) {
      const { rows } = await db.query(INSERT_COMMENT, [
        id,
        comment.id,
        JSON.stringify(comment),
        origin,
        Boolean(claim),
        claim?.claim ?? null,
        claim?.cropKey ?? null,
        editKeyHash ?? null,
        clientInfo ? JSON.stringify(clientInfo) : null,
        notify(),
      ]);
      return rows.length === 1;
    },
    async editClientComment(id, commentId, editKeyHash, body, now) {
      // The key is checked in constant time here; the update then matches the same hash again,
      // so the check and the change can't fall apart. Only the status can have moved in between
      // (a resolve, which takes the same row lock): the update then matches nothing.
      const { rows: found } = await db.query<{ edit_key_hash: string | null }>(
        `SELECT edit_key_hash FROM squint_share_comments WHERE ${CLIENT_ROW}`,
        [id, commentId],
      );
      const stored = found[0]?.edit_key_hash;
      if (!stored || !hashesMatch(editKeyHash, stored)) return "missing";
      const { rows } = await db.query<{ data: SharedComment }>(
        `UPDATE squint_share_comments SET
           data = data || jsonb_build_object('body', $4::text, 'editedAt', $5::bigint,
             'updatedAt', $5::bigint),
           edit_seq = nextval('squint_share_seq')
         WHERE ${CLIENT_ROW} AND edit_key_hash = $3 AND data->>'status' = 'active'
         RETURNING data`,
        [id, commentId, stored, body, now],
      );
      if (rows[0]) return rows[0].data;
      // Resolved, or deleted by the owner's push since the check.
      const { rows: still } = await db.query(
        `SELECT 1 FROM squint_share_comments WHERE ${CLIENT_ROW}`,
        [id, commentId],
      );
      return still.length === 1 ? "locked" : "missing";
    },
    async setClientCommentStatus(id, commentId, { status, resolvedAt, updatedAt }) {
      const { rows } = await db.query(
        `UPDATE squint_share_comments SET data = CASE
           WHEN $3 = 'resolved'
             THEN data || jsonb_build_object('status', 'resolved', 'updatedAt', $5::bigint)
               || jsonb_strip_nulls(jsonb_build_object('resolvedAt', $4::bigint))
           ELSE (data - 'resolvedAt')
             || jsonb_build_object('status', 'active', 'updatedAt', $5::bigint)
         END
         WHERE ${CLIENT_ROW} RETURNING id`,
        [id, commentId, status, resolvedAt, updatedAt],
      );
      return rows.length === 1;
    },
    async confirmComment(id, commentId, claim) {
      const { rows } = await db.query(CONFIRM_COMMENT, [id, commentId, claim, notify()]);
      return rows.length === 1;
    },
    async deleteClaim(id, commentId, claim) {
      const { rows } = await db.query(
        `DELETE FROM squint_share_comments
         WHERE share_id = $1 AND id = $2 AND pending AND claim = $3 RETURNING id`,
        [id, commentId, claim],
      );
      return rows.length === 1;
    },
    async cropKeyOf(id, commentId) {
      const { rows } = await db.query<{ key: string }>(
        `SELECT COALESCE(crop_key, 'crop:' || id) AS key FROM squint_share_comments
         WHERE share_id = $1 AND id = $2 AND NOT pending AND jsonb_typeof(data->'crop') = 'object'`,
        [id, commentId],
      );
      return rows[0]?.key ?? null;
    },
    async pendingSince(id, commentId) {
      const { rows } = await db.query<{ since: string | number }>(
        `SELECT (data->>'createdAt')::bigint AS since FROM squint_share_comments
         WHERE share_id = $1 AND id = $2 AND pending`,
        [id, commentId],
      );
      return rows[0] ? Number(rows[0].since) : null;
    },
    async deleteStalePending(id, cutoff, commentId) {
      const { rows } = await db.query<{ id: string }>(
        `DELETE FROM squint_share_comments
         WHERE share_id = $1 AND pending AND (data->>'createdAt')::bigint < $2
           AND ($3::text IS NULL OR id = $3)
         RETURNING id`,
        [id, cutoff, commentId ?? null],
      );
      return rows.map((row) => row.id);
    },
    async deleteSnapshots(id, ids) {
      await db.query("DELETE FROM squint_share_snapshots WHERE share_id = $1 AND id = ANY($2)", [
        id,
        [...ids],
      ]);
    },
    async deleteComments(id, ids) {
      await db.query("DELETE FROM squint_share_comments WHERE share_id = $1 AND id = ANY($2)", [
        id,
        [...ids],
      ]);
    },
    replies: (id) => list<SharedReply>("squint_share_replies", id, "", ", client_info"),
    async upsertReply(id, reply) {
      await unlessCommentGone(db, inTransaction, () =>
        db.query(UPSERT_REPLY, [id, reply.commentId, reply.id, JSON.stringify(reply)]),
      );
    },
    async addClientReply(id, reply, caps, clientInfo) {
      const inserted = await unlessCommentGone(db, inTransaction, () =>
        db.query(ADD_CLIENT_REPLY, [
          id,
          reply.commentId,
          reply.id,
          JSON.stringify(reply),
          clientInfo ? JSON.stringify(clientInfo) : null,
          caps.link,
          caps.comment,
          notify(),
        ]),
      );
      if (!inserted) return "missing";
      if (inserted.rows.length === 1) return "added";
      const { rows } = await db.query<{ taken: boolean; status: string | null }>(
        CLIENT_REPLY_REFUSAL,
        [id, reply.commentId, reply.id],
      );
      const [refusal] = rows;
      if (refusal?.taken) return "exists";
      if (!refusal?.status) return "missing";
      return refusal.status === "active" ? "full" : "locked";
    },
    async deleteReplies(id, ids) {
      await db.query("DELETE FROM squint_share_replies WHERE share_id = $1 AND id = ANY($2)", [
        id,
        [...ids],
      ]);
    },
    async withShareLock(id, run) {
      if (!canTransact(db)) {
        // An xact lock outside a transaction would be let go at once (a bare pool runs each
        // statement on its own), so only a store known to be in one may take it here.
        if (!inTransaction) throw new Error("withShareLock needs a Database or a transaction.");
        await lockShare(db, id);
        return run(bound(db));
      }
      return db.transaction(async (tx) => {
        await lockShare(tx, id);
        return run(bound(tx));
      });
    },
    async withReviewLock(id, run) {
      // The project's row first (FOR KEY SHARE), then the share's: the order attaching a share,
      // purging a project and a Finish take them in. A guest's write takes the project anyway,
      // through its outbox row's foreign key, so taking it second could wait in a circle with
      // an attach holding the project and waiting for the share. A share with no project
      // (anonymous) has none to take.
      // FOR SHARE: a Pause, Extend, Reopen or Finish (each locks the row FOR NO KEY UPDATE)
      // waits for this transaction, and one already under way is waited for. The share is then
      // read in a statement of its own: its snapshot starts after that wait, so it sees a
      // sign-off the Finish inserted, which the locking statement's older snapshot wouldn't.
      const locked = async (tx: Queryable, inner: ShareStore) => {
        await tx.query(
          `SELECT 1 FROM projects WHERE (workspace_id, id) =
             (SELECT workspace_id, project_id FROM squint_shares WHERE id = $1)
           FOR KEY SHARE`,
          [id],
        );
        await tx.query("SELECT 1 FROM squint_shares WHERE id = $1 FOR SHARE", [id]);
        const { rows } = await tx.query<ShareRow>(
          `SELECT ${READ_COLUMNS} FROM ${READ_FROM} WHERE squint_shares.id = $1`,
          [id],
        );
        return run(rows[0] ? toRecord(rows[0]) : null, inner);
      };
      if (!canTransact(db)) {
        if (!inTransaction) throw new Error("withReviewLock needs a Database or a transaction.");
        return locked(db, this);
      }
      return db.transaction((tx) => locked(tx, bound(tx)));
    },
    async signOff(id, input, now) {
      const enqueue = notify();
      if (canTransact(db)) return db.transaction((tx) => signOffLink(tx, id, input, now, enqueue));
      if (!inTransaction) throw new Error("signOff needs a Database or a transaction.");
      return signOffLink(db, id, input, now, enqueue);
    },
    async teamOnlyIds(id) {
      const { rows } = await db.query<{ kind: "comment" | "reply"; id: string }>(TEAM_ONLY_IDS, [
        id,
      ]);
      const ids = (kind: string) =>
        new Set(rows.filter((row) => row.kind === kind).map((row) => row.id));
      return { comments: ids("comment"), replies: ids("reply") } satisfies TeamOnlyIds;
    },
    async blobSizes(id) {
      const { rows } = await db.query<Pick<BlobRow, "key" | "size">>(
        "SELECT key, size FROM squint_share_blobs WHERE share_id = $1",
        [id],
      );
      return rows.map(({ key, size }) => ({ key, size: Number(size) }));
    },
    async getBlob(id, key) {
      const { rows } = await db.query<BlobRow>(
        "SELECT key, content_type, size, bytes, blob_url FROM squint_share_blobs WHERE share_id = $1 AND key = $2",
        [id, key],
      );
      return rows[0] ? toStoredBlob(rows[0]) : null;
    },
    async putBlob(id, blob) {
      const inline = blob.location.kind === "inline" ? blob.location.bytes : null;
      const url = blob.location.kind === "vercel" ? blob.location.url : null;
      await db.query(
        `INSERT INTO squint_share_blobs (share_id, key, content_type, size, bytes, blob_url)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (share_id, key) DO UPDATE SET content_type = EXCLUDED.content_type,
           size = EXCLUDED.size, bytes = EXCLUDED.bytes, blob_url = EXCLUDED.blob_url`,
        [id, blob.key, blob.contentType, blob.size, inline, url],
      );
    },
    async putBlobPart(id, key, part, bytes) {
      await db.query(
        `INSERT INTO squint_share_blob_parts (share_id, key, part, bytes) VALUES ($1, $2, $3, $4)
         ON CONFLICT (share_id, key, part) DO UPDATE SET bytes = EXCLUDED.bytes`,
        [id, key, part, bytes],
      );
    },
    async blobParts(id, key) {
      const { rows } = await db.query<{ part: number; bytes: Uint8Array }>(
        "SELECT part, bytes FROM squint_share_blob_parts WHERE share_id = $1 AND key = $2 ORDER BY part",
        [id, key],
      );
      return rows.map((row) => ({ part: Number(row.part), bytes: new Uint8Array(row.bytes) }));
    },
    async deleteBlobParts(id, key) {
      await db.query("DELETE FROM squint_share_blob_parts WHERE share_id = $1 AND key = $2", [
        id,
        key,
      ]);
    },
    async deleteBlobs(id, keys) {
      if (keys.length === 0) return [];
      const found = await locations(id, keys);
      await db.query("DELETE FROM squint_share_blobs WHERE share_id = $1 AND key = ANY($2)", [
        id,
        [...keys],
      ]);
      return found;
    },
  };
}
