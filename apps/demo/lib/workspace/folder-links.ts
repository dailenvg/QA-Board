import { audit, type FolderShareAction } from "../account/audit";
import { hashPassword } from "../auth/password";
import type { Database } from "../db/database";
import { entryJoins, folderEntryKey } from "../share/folder-entries";
import type { Queryable } from "../share/migrate";
import { shareClosure, shareReviewEndsAt } from "../share/service";
import { READ_COLUMNS, SHARE_ANSWERS, toRecord, type ShareRow } from "../share/share-sql";
import { createSecret, createShareId, hashSecret } from "../share/tokens";
import { authSecretKey, openSecret, sealSecret } from "./sealed-secrets";
import { passwordState } from "./share-links";
import { done, refuse, type QueryResult } from "./query-result";
import { toDate, toMs, toMsOrNull } from "./times";
import type { FolderLinkSettings } from "./schemas";
import type {
  FolderEntryOutcome,
  FolderLinkEntry,
  FolderLinkPending,
  FolderShare,
  FolderShareLink,
  SharePasswordState,
} from "./types";

/**
 * A folder's guest link (4b-4 §5, 065), as the team manages it: one per folder, listing only
 * the projects a member who can manage client review links added to it (Decision 1, Option A).
 * Its token is sealed at rest, bound to the workspace, the folder and the field, and opened for
 * members only. Every write is audited, targeting the folder. Project links are never touched
 * here (D15).
 */

/** What a folder link's token is sealed to. */
export const folderLinkSecretContext = (workspaceId: string, folderId: string) =>
  `folder-link:${workspaceId}:${folderId}:token`;

/** Who's acting, in which workspace: the session's. */
interface Actor {
  userId: string;
  workspaceId: string;
}

interface LinkRow {
  id: string;
  folder_id: string;
  token_sealed: string;
  created_at: Date;
  client_name: string | null;
  password_set_at: Date | null;
  invited_count: number;
}

const LINK_COLUMNS =
  "link.id, link.folder_id, link.token_sealed, link.created_at, link.client_name, link.password_set_at, link.invited_count";

/** A link row with its token opened for a member. */
function toShare(row: LinkRow, workspaceId: string, secret?: string) {
  return {
    id: row.id,
    token: openSecret(
      row.token_sealed,
      folderLinkSecretContext(workspaceId, row.folder_id),
      authSecretKey(secret),
    ),
    createdAt: toMs(row.created_at),
    clientName: row.client_name,
    passwordSetAt: toMsOrNull(row.password_set_at),
    invitedCount: Number(row.invited_count),
  };
}

/**
 * The ids of the projects on each of the workspace's folder links, as guests see them (the
 * entry rule): a stale row (a replaced link, a closed or moved-out project) isn't among them.
 */
const ENTRY_PROJECT_IDS = `COALESCE((
    SELECT array_agg(entry.project_id ORDER BY entry.project_id)
    FROM folder_share_links AS counted ${entryJoins("counted")}
    WHERE counted.id = link.id AND ${SHARE_ANSWERS}
  ), '{}') AS entry_project_ids`;

/**
 * Every folder link of the workspace, with its token opened, for the member's workspace load
 * (`WorkspaceStart.folderLinks`). Members only: never in a guest's answer.
 */
export async function listFolderLinks(
  db: Queryable,
  workspaceId: string,
  secret?: string,
): Promise<FolderShare[]> {
  const { rows } = await db.query<LinkRow & { entry_project_ids: string[] }>(
    `SELECT ${LINK_COLUMNS}, ${ENTRY_PROJECT_IDS}
     FROM folder_share_links AS link WHERE link.workspace_id = $1
     ORDER BY link.created_at, link.id`,
    [workspaceId],
  );
  return rows.map((row) => ({
    folderId: row.folder_id,
    ...toShare(row, workspaceId, secret),
    entryProjectIds: row.entry_project_ids,
  }));
}

/** The projects on the link now, by the entry rule, with what their guests see of each. */
async function linkEntries(db: Queryable, linkId: string, now: number): Promise<FolderLinkEntry[]> {
  const { rows } = await db.query<ShareRow & { project_id: string }>(
    `SELECT entry.project_id, ${READ_COLUMNS}
     FROM folder_share_links AS link ${entryJoins()}
     WHERE link.id = $1 AND ${SHARE_ANSWERS}
     ORDER BY project.name, project.id`,
    [linkId],
  );
  return rows.map((row) => {
    const share = toRecord(row);
    return {
      projectId: row.project_id,
      shareId: share.id,
      closure: shareClosure(share, now),
      reviewEndsAt: shareReviewEndsAt(share),
      hasPassword: share.password !== null,
      signOff: share.signOff ? { name: share.signOff.name, at: share.signOff.at } : null,
    };
  });
}

interface PendingRow {
  project_id: string;
  share_id: string | null;
  entry_share_id: string | null;
  client_name: string | null;
  password_set_at: Date | null;
  finished: boolean;
  client_comments: number | string;
}

/**
 * The folder's live, unarchived projects that aren't on the link (`onLink` lists those that
 * are), each with why, and for a linked one its current share and D5's flags.
 */
async function pendingProjects(
  db: Queryable,
  workspaceId: string,
  folderId: string,
  linkId: string,
  onLink: readonly string[],
): Promise<FolderLinkPending[]> {
  const { rows } = await db.query<PendingRow>(
    `SELECT project.id AS project_id, share.id AS share_id, entry.share_id AS entry_share_id,
       share.client_name, share.password_set_at,
       EXISTS (
         SELECT 1 FROM review_signoffs AS signoff
         WHERE signoff.share_id = share.id AND signoff.reopened_at IS NULL
       ) AS finished,
       (SELECT count(*) FROM squint_share_comments AS shared
        WHERE shared.share_id = share.id AND shared.origin = 'client' AND NOT shared.pending
       ) AS client_comments
     FROM projects AS project
     LEFT JOIN project_share_links AS project_link
       ON project_link.workspace_id = project.workspace_id AND project_link.project_id = project.id
     LEFT JOIN squint_shares AS share ON share.id = project_link.share_id
     LEFT JOIN folder_share_entries AS entry
       ON entry.link_id = $3 AND entry.project_id = project.id
     WHERE project.workspace_id = $1 AND project.folder_id = $2
       AND project.deleted_at IS NULL AND project.archived_at IS NULL
       AND NOT (project.id = ANY($4::text[]))
     ORDER BY project.name, project.id`,
    [workspaceId, folderId, linkId, [...onLink]],
  );
  return rows.map((row): FolderLinkPending => {
    if (!row.share_id) return { projectId: row.project_id, reason: "unlinked" };
    const replaced = row.entry_share_id !== null && row.entry_share_id !== row.share_id;
    return {
      projectId: row.project_id,
      reason: replaced ? "link-replaced" : "not-added",
      shareId: row.share_id,
      clientName: row.client_name,
      clientComments: Number(row.client_comments),
      hasPassword: row.password_set_at !== null,
      finished: row.finished,
    };
  });
}

/**
 * The folder's guest link with its token, the projects on it as guests see them, and the
 * folder's other live projects (`pending`); null when the folder has none.
 */
export async function getFolderLink(
  db: Queryable,
  workspaceId: string,
  folderId: string,
  now: number,
  secret?: string,
): Promise<FolderShareLink | null> {
  const { rows } = await db.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM folder_share_links AS link
     WHERE link.workspace_id = $1 AND link.folder_id = $2`,
    [workspaceId, folderId],
  );
  const row = rows[0];
  if (!row) return null;
  const entries = await linkEntries(db, row.id, now);
  const onLink = entries.map((entry) => entry.projectId);
  const pending = await pendingProjects(db, workspaceId, folderId, row.id, onLink);
  return { ...toShare(row, workspaceId, secret), entries, pending };
}

/**
 * Makes the folder's guest link on the server: a new token (`createSecret`), kept hashed and
 * sealed, audited as `folder_share.created`. It adds no projects. `exists` when the folder has
 * one; `not-found` for a folder that isn't the workspace's (or is deleted meanwhile: the folder
 * row is locked FOR KEY SHARE first, as the insert's foreign key would).
 */
export async function createFolderLink(
  db: Database,
  actor: Actor,
  folderId: string,
  now: number,
  secret?: string,
): Promise<QueryResult<null>> {
  const { workspaceId } = actor;
  const token = createSecret();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `WITH folder AS (
         SELECT 1 FROM folders WHERE workspace_id = $2 AND id = $3 FOR KEY SHARE
       )
       INSERT INTO folder_share_links
         (id, workspace_id, folder_id, token_hash, token_sealed, created_by_user_id, created_at)
       SELECT $1, $2, $3, $4, $5, $6, $7 FROM folder
       ON CONFLICT (workspace_id, folder_id) DO NOTHING RETURNING id`,
      [
        createShareId(),
        workspaceId,
        folderId,
        hashSecret(token),
        sealSecret(token, folderLinkSecretContext(workspaceId, folderId), authSecretKey(secret)),
        actor.userId,
        new Date(now),
      ],
    );
    if (rows.length === 0) {
      const { rows: folder } = await tx.query(
        "SELECT 1 FROM folders WHERE workspace_id = $1 AND id = $2",
        [workspaceId, folderId],
      );
      return refuse(folder.length === 0 ? "not-found" : "exists");
    }
    await audit(tx, folderAudit(actor, folderId, "folder_share.created", ["link"]), now);
    return done(null);
  });
}

/** One audit entry of a folder link, targeting its folder. */
function folderAudit(
  { userId, workspaceId }: Actor,
  folderId: string,
  action: FolderShareAction,
  fields: readonly string[],
) {
  return {
    actorUserId: userId,
    workspaceId,
    action,
    target: { type: "folder", id: folderId },
    fields,
  } as const;
}

/**
 * Revokes the folder's guest link: it stops working at once, and its entries go with it (the
 * foreign key). Each project's own review link keeps working (D15). False without one.
 */
export async function revokeFolderLink(
  db: Database,
  actor: Actor,
  folderId: string,
  now: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      "DELETE FROM folder_share_links WHERE workspace_id = $1 AND folder_id = $2 RETURNING id",
      [actor.workspaceId, folderId],
    );
    if (rows.length === 0) return false;
    await audit(tx, folderAudit(actor, folderId, "folder_share.revoked", ["link"]), now);
    return true;
  });
}

/**
 * Changes who the folder's guest link is for (`clientName`, cleaned; null clears it): its list,
 * its lock screen, its preview and every project opened through it name them (D9). Audited as
 * `folder_share.settings_changed` with the field, never the name. Null without a link.
 */
export async function changeFolderLinkSettings(
  db: Database,
  actor: Actor,
  folderId: string,
  { clientName }: FolderLinkSettings,
  now: number,
): Promise<{ clientName: string | null } | null> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ client_name: string | null }>(
      `UPDATE folder_share_links SET client_name = $3
       WHERE workspace_id = $1 AND folder_id = $2 RETURNING client_name`,
      [actor.workspaceId, folderId, clientName],
    );
    const row = rows[0];
    if (!row) return null;
    await audit(
      tx,
      folderAudit(actor, folderId, "folder_share.settings_changed", ["clientName"]),
      now,
    );
    return { clientName: row.client_name };
  });
}

/**
 * Sets, changes or (with null) removes the password guests of the folder's link must enter
 * before they see its list or any project on it (B3), and records who did it (never the
 * password or its hash). Any new password, even the same one again, voids every folder pass
 * issued before it (`guest-pass.ts`), as removing it does; projects' own passwords and passes
 * are untouched (D8). Null without a link.
 */
export async function changeFolderLinkPassword(
  db: Database,
  actor: Actor,
  folderId: string,
  password: string | null,
  now: number,
): Promise<SharePasswordState | null> {
  // Hashed before the transaction: Argon2 takes a while and needs no lock.
  const hash = password === null ? null : await hashPassword(password);
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ password_set_at: Date | null }>(
      `UPDATE folder_share_links SET password_hash = $3, password_set_at = $4
       WHERE workspace_id = $1 AND folder_id = $2 RETURNING password_set_at`,
      [actor.workspaceId, folderId, hash, hash === null ? null : toDate(now)],
    );
    const row = rows[0];
    if (!row) return null;
    const action = hash === null ? "folder_share.password_removed" : "folder_share.password_set";
    await audit(tx, folderAudit(actor, folderId, action, ["password"]), now);
    return passwordState(row.password_set_at);
  });
}

/** One project an Add names: the project, and the share the member saw it linked by. */
export interface FolderEntryInput {
  projectId: string;
  shareId: string;
}

/** The folder link's row, locked FOR KEY SHARE: a revoke or the folder's delete waits for it. */
async function lockedLink(tx: Queryable, workspaceId: string, folderId: string) {
  const { rows } = await tx.query<{ id: string; folder_id: string }>(
    `SELECT id, folder_id FROM folder_share_links
     WHERE workspace_id = $1 AND folder_id = $2 FOR KEY SHARE`,
    [workspaceId, folderId],
  );
  return rows[0] ?? null;
}

/**
 * Of `ids`, the projects still directly in the link's folder and not trashed, locked FOR SHARE
 * in id order: a move waits for the Add (then deletes its entries), and one that came first
 * leaves the project out. The folder is bound as a value, never joined, so only project rows
 * are locked, and never a trashed one a folder delete holds (§6).
 */
async function lockInFolder(
  tx: Queryable,
  workspaceId: string,
  folderId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM projects
     WHERE workspace_id = $1 AND id = ANY($2::text[]) AND deleted_at IS NULL AND folder_id = $3
     ORDER BY id FOR SHARE`,
    [workspaceId, [...ids], folderId],
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * The current review link's share of each of `ids`, its share row locked FOR KEY SHARE: a
 * revoke (a plain delete of the share) either waits for the Add, then deletes the new entry
 * with the share, or came first, and the project reads as unlinked, never as a foreign key
 * error.
 */
async function lockCurrentShares(
  tx: Queryable,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const { rows } = await tx.query<{ project_id: string; share_id: string }>(
    `SELECT project_link.project_id, share.id AS share_id
     FROM project_share_links AS project_link
     JOIN squint_shares AS share ON share.id = project_link.share_id
     WHERE project_link.workspace_id = $1 AND project_link.project_id = ANY($2::text[])
     ORDER BY project_link.project_id
     FOR KEY SHARE OF share`,
    [workspaceId, [...ids]],
  );
  return new Map(rows.map((row) => [row.project_id, row.share_id]));
}

/**
 * Adds projects to the folder's guest link (Rev 3, B1), each pinned to the share the member saw
 * it linked by (`shareId`): a project no longer directly in the folder, or trashed, is
 * `not-in-folder`; one without a review link (or whose link was revoked meanwhile) `unlinked`;
 * one whose link isn't that share any more (replaced since the member looked, or a share of
 * another project) `link-replaced`, and nothing is written for it, so an Add never puts on a
 * link the member didn't see. The rest are `added`, upserted in project-id order. Audited as
 * `folder_share.projects_added` with how many. Null without a link. Locks, in order: the folder
 * link's row, the projects, their shares (§6).
 */
export async function addFolderEntries(
  db: Database,
  actor: Actor,
  folderId: string,
  entries: readonly FolderEntryInput[],
  now: number,
  secret?: string,
): Promise<Array<{ projectId: string; outcome: FolderEntryOutcome }> | null> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const link = await lockedLink(tx, workspaceId, folderId);
    if (!link) return null;
    const ids = [...new Set(entries.map((entry) => entry.projectId))].sort();
    const inFolder = await lockInFolder(tx, workspaceId, link.folder_id, ids);
    const current = await lockCurrentShares(tx, workspaceId, [...inFolder]);
    const outcomes = entries.map(({ projectId, shareId }) => {
      const outcome: FolderEntryOutcome = !inFolder.has(projectId)
        ? "not-in-folder"
        : !current.has(projectId)
          ? "unlinked"
          : current.get(projectId) === shareId
            ? "added"
            : "link-replaced";
      return { projectId, shareId, outcome };
    });
    const added = outcomes
      .filter((entry) => entry.outcome === "added")
      .sort((a, b) => (a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0));
    for (const { projectId, shareId } of added) {
      await tx.query(
        `INSERT INTO folder_share_entries
           (link_id, workspace_id, project_id, share_id, entry_key, added_by_user_id, added_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (link_id, project_id) DO UPDATE SET share_id = EXCLUDED.share_id,
           entry_key = EXCLUDED.entry_key, added_by_user_id = EXCLUDED.added_by_user_id,
           added_at = EXCLUDED.added_at`,
        [
          link.id,
          workspaceId,
          projectId,
          shareId,
          folderEntryKey(link.id, shareId, secret),
          actor.userId,
          new Date(now),
        ],
      );
    }
    if (added.length > 0) {
      await audit(
        tx,
        {
          actorUserId: actor.userId,
          workspaceId,
          action: "folder_share.projects_added",
          target: { type: "folder", id: folderId },
          fields: ["entries"],
          meta: { added: added.length },
        },
        now,
      );
    }
    return outcomes.map(({ projectId, outcome }) => ({ projectId, outcome }));
  });
}

/**
 * Takes a project off the folder's guest link (the folder link's row locked FOR KEY SHARE
 * first), audited as `folder_share.project_removed`. Answers the share its entry named, which
 * an Undo sends back as it was (`addFolderEntries`). Null without a link or without that entry.
 */
export async function removeFolderEntry(
  db: Database,
  actor: Actor,
  folderId: string,
  projectId: string,
  now: number,
): Promise<{ shareId: string } | null> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const link = await lockedLink(tx, workspaceId, folderId);
    if (!link) return null;
    const { rows } = await tx.query<{ share_id: string }>(
      `DELETE FROM folder_share_entries WHERE link_id = $1 AND project_id = $2
       RETURNING share_id`,
      [link.id, projectId],
    );
    const row = rows[0];
    if (!row) return null;
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "folder_share.project_removed",
        target: { type: "folder", id: folderId },
        fields: ["entries"],
        meta: { project: projectId },
      },
      now,
    );
    return { shareId: row.share_id };
  });
}

/**
 * A project moved to another folder comes off every folder link (§5.3): run in the move's
 * transaction, after its UPDATE (which holds the project's row), so moving it back never
 * brings it back.
 */
export async function dropFolderEntries(
  tx: Queryable,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  await tx.query("DELETE FROM folder_share_entries WHERE workspace_id = $1 AND project_id = $2", [
    workspaceId,
    projectId,
  ]);
}
