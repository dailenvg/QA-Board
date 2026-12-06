import { createHmac } from "node:crypto";
import { brandColor, SQUINT_BRAND } from "./brand";
import { pageBlobKey } from "./keys";
import type { Queryable } from "./migrate";
import { serverKey } from "./server-key";
import { READ_COLUMNS, READ_FROM, SHARE_ANSWERS, toRecord, type ShareRow } from "./share-sql";
import type { ShareStore } from "./store";
import type { FolderEntryRecord, FolderLinkRecord, SharedSource, StoredBlob } from "./types";

/**
 * Folder links' entries (4b-4 §5.1, Decision 1, Option A): their keys, and the entry rule, the
 * one definition of which projects are on a folder link, as SQL. The guest resolver
 * (`folder-access.ts`), the listing, the team's GET and `entryProjectIds` all read it, so the
 * team sees exactly what guests see. A project is on a link while:
 * - an entry row of the link names it, and the share it was added with;
 * - that share is still the project's review link (a replaced or revoked link drops out);
 * - the project is still directly in the link's folder, live and unarchived (D2);
 * - the share answers (`SHARE_ANSWERS`: its workspace open and not suspended).
 */

/** Which key derives entry keys. A new version leaves stored keys as they are. */
const ENTRY_KEY_INFO = "squint/folder-entry/v1";
const ENTRY_KEY_LENGTH = 22;

/**
 * A project's entry key on a folder link: 22 characters of an HMAC of the link's id and the
 * share it was added with. Stable while the entry names that share (Remove then Undo gives the
 * same URL back), different once its link is replaced. Stored with the row (`entry_key`).
 */
export function folderEntryKey(
  linkId: string,
  shareId: string,
  secret: string | undefined = process.env.AUTH_SECRET,
): string {
  return createHmac("sha256", serverKey(ENTRY_KEY_INFO, secret))
    .update(`${linkId}:${shareId}`, "utf8")
    .digest("base64url")
    .slice(0, ENTRY_KEY_LENGTH);
}

/**
 * The entry rule, as joins from `folder_share_links AS <link>`: each entry of the link whose
 * project is directly in the link's folder, live and unarchived, whose share is still the
 * project's review link, with that share's row and open sign-off (`READ_FROM`). Pair it with
 * `SHARE_ANSWERS` in the WHERE. Shared by the guest resolver, the listing, the team's GET and
 * `entryProjectIds`, so the team sees exactly what guests see.
 */
export function entryJoins(link = "link"): string {
  return `JOIN folder_share_entries AS entry
      ON entry.link_id = ${link}.id AND entry.workspace_id = ${link}.workspace_id
    JOIN projects AS project
      ON project.workspace_id = entry.workspace_id AND project.id = entry.project_id
      AND project.folder_id = ${link}.folder_id
      AND project.deleted_at IS NULL AND project.archived_at IS NULL
    JOIN project_share_links AS project_link
      ON project_link.workspace_id = entry.workspace_id
      AND project_link.project_id = entry.project_id AND project_link.share_id = entry.share_id
    JOIN (${READ_FROM}) ON squint_shares.id = entry.share_id`;
}

/** How many projects are on the link whose id is `linkId` (an SQL expression), by the entry rule. */
export const entryCount = (
  linkId: string,
) => `(SELECT count(*)::int FROM folder_share_links AS counted
    ${entryJoins("counted")}
    WHERE counted.id = ${linkId} AND ${SHARE_ANSWERS})`;

/** The folder link's workspace isn't archived or waiting to be deleted. */
const LINK_OPEN = `NOT EXISTS (
  SELECT 1 FROM workspaces AS closed
  WHERE closed.id = link.workspace_id
    AND (closed.archived_at IS NOT NULL OR closed.delete_after IS NOT NULL)
)`;

/** The folder link's workspace is suspended by the Squint admin (046). */
const LINK_SUSPENDED = `EXISTS (
  SELECT 1 FROM workspaces AS suspended
  WHERE suspended.id = link.workspace_id AND suspended.suspended_at IS NOT NULL
)`;

const LINK_ANSWERS = `${LINK_OPEN} AND NOT ${LINK_SUSPENDED}`;
const LINK_PAUSED = `${LINK_OPEN} AND ${LINK_SUSPENDED}`;

/** A folder link's columns, prefixed `link_`, from `folder_share_links AS link` and its folder. */
const LINK_COLUMNS = `link.id AS link_id, link.token_hash AS link_token_hash,
  folder.name AS link_folder_name, link.client_name AS link_client_name,
  link.password_hash AS link_password_hash, link.password_set_at AS link_password_set_at,
  ${entryCount("link.id")} AS link_entries`;

const LINK_FROM = `folder_share_links AS link
  JOIN folders AS folder ON folder.workspace_id = link.workspace_id AND folder.id = link.folder_id`;

interface LinkRow {
  link_id: string;
  link_token_hash: string;
  link_folder_name: string;
  link_client_name: string | null;
  link_password_hash: string | null;
  link_password_set_at: Date | string | null;
  link_entries: number | string;
}

interface EntryRow extends ShareRow {
  entry_key: string;
  comment_count: number | string;
  open_count: number | string;
  latest_snapshot: string | null;
}

function toLink(row: LinkRow): FolderLinkRecord {
  return {
    id: row.link_id,
    tokenHash: row.link_token_hash,
    folderName: row.link_folder_name,
    clientName: row.link_client_name,
    password:
      row.link_password_hash && row.link_password_set_at
        ? { hash: row.link_password_hash, setAt: new Date(row.link_password_set_at).getTime() }
        : null,
    entries: Number(row.link_entries),
  };
}

/** A page project's first page, or a website's latest snapshot: the tile's picture. */
function thumbKeyOf(source: SharedSource, latestSnapshot: string | null): string | null {
  if (source.kind === "url") return latestSnapshot && `snapshot:${latestSnapshot}`;
  const [first] = source.pages;
  return first ? pageBlobKey(first.id, first.rev) : null;
}

/**
 * The link's visible comments on the entry's share: every confirmed row, the team's shared ones
 * and clients', never one its project keeps to its team (D41).
 */
const VISIBLE_COMMENTS = `FROM squint_share_comments AS shared
  WHERE shared.share_id = squint_shares.id AND NOT shared.pending
    AND NOT EXISTS (
      SELECT 1 FROM comments AS hidden
      WHERE hidden.project_id = squint_shares.project_id AND hidden.id = shared.id
        AND hidden.team_only
    )`;

/** The folder link's workspace and its logo row, as the share store's `BRAND_FROM`. */
const FOLDER_BRAND_FROM = `folder_share_links AS link
  JOIN workspaces AS workspace ON workspace.id = link.workspace_id
  LEFT JOIN workspace_blobs AS logo
    ON logo.workspace_id = workspace.id AND logo.key = workspace.logo_blob_key
    AND logo.project_id IS NULL
    AND starts_with(logo.key, 'ws/' || workspace.id::text || '/brand/logo/')`;

/** The share store's folder reads on Postgres (`ShareStore.folderLink` and the rest). */
export function postgresFolderReads(
  db: Queryable,
): Pick<
  ShareStore,
  | "folderLink"
  | "pausedFolderLink"
  | "folderEntry"
  | "folderEntries"
  | "folderBrand"
  | "folderBrandLogo"
> {
  const linkWhere = async (tokenHash: string, answers: string) => {
    const { rows } = await db.query<LinkRow>(
      `SELECT ${LINK_COLUMNS} FROM ${LINK_FROM} WHERE link.token_hash = $1 AND ${answers}`,
      [tokenHash],
    );
    return rows[0] ? toLink(rows[0]) : null;
  };
  return {
    folderLink: (tokenHash) => linkWhere(tokenHash, LINK_ANSWERS),
    pausedFolderLink: (tokenHash) => linkWhere(tokenHash, LINK_PAUSED),
    async folderEntry(tokenHash, entryKey) {
      const { rows } = await db.query<LinkRow & ShareRow>(
        `SELECT ${LINK_COLUMNS}, ${READ_COLUMNS}
         FROM ${LINK_FROM} ${entryJoins()}
         WHERE link.token_hash = $1 AND entry.entry_key = $2 AND ${LINK_ANSWERS}
           AND ${SHARE_ANSWERS}`,
        [tokenHash, entryKey],
      );
      const row = rows[0];
      return row ? { link: toLink(row), share: toRecord(row) } : null;
    },
    async folderEntries(linkId) {
      const { rows } = await db.query<EntryRow>(
        `SELECT ${READ_COLUMNS}, entry.entry_key,
           (SELECT count(*) ${VISIBLE_COMMENTS}) AS comment_count,
           (SELECT count(*) ${VISIBLE_COMMENTS} AND shared.data->>'status' = 'active') AS open_count,
           (SELECT snapshot.id FROM squint_share_snapshots AS snapshot
            WHERE snapshot.share_id = squint_shares.id AND NOT snapshot.pending
            ORDER BY snapshot.seq DESC LIMIT 1) AS latest_snapshot
         FROM folder_share_links AS link ${entryJoins()}
         WHERE link.id = $1 AND ${LINK_ANSWERS} AND ${SHARE_ANSWERS}
         ORDER BY lower(squint_shares.project->>'name'), squint_shares.project->>'name',
           entry.entry_key`,
        [linkId],
      );
      return rows.map((row): FolderEntryRecord => {
        const share = toRecord(row);
        return {
          key: row.entry_key,
          share,
          counts: { comments: Number(row.comment_count), open: Number(row.open_count) },
          thumbKey: thumbKeyOf(share.project.source, row.latest_snapshot),
        };
      });
    },
    async folderBrand(linkId) {
      const { rows } = await db.query<{
        name: string;
        brand_color: string | null;
        logo_key: string | null;
      }>(
        `SELECT workspace.name, workspace.brand_color, logo.key AS logo_key
         FROM ${FOLDER_BRAND_FROM} WHERE link.id = $1 AND ${LINK_ANSWERS}`,
        [linkId],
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
    async folderBrandLogo(linkId) {
      const { rows } = await db.query<{
        key: string;
        content_type: string;
        size: number;
        bytes: Uint8Array | null;
        blob_url: string | null;
      }>(
        `SELECT logo.key, logo.content_type, logo.size, logo.bytes, logo.blob_url
         FROM ${FOLDER_BRAND_FROM}
         WHERE link.id = $1 AND logo.key IS NOT NULL AND ${LINK_ANSWERS}`,
        [linkId],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        key: row.key,
        contentType: row.content_type,
        size: Number(row.size),
        location: row.blob_url
          ? { kind: "vercel", url: row.blob_url }
          : { kind: "inline", bytes: new Uint8Array(row.bytes ?? []) },
      } satisfies StoredBlob;
    },
  };
}
