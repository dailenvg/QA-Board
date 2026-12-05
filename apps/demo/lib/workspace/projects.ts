import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { audit } from "../account/audit";
import { toSignOff } from "../share/sign-offs";
import type { Page, PagesSource, ProjectSource, ProjectStage } from "../store/types";
import { placeFrameComments } from "./comments";
import { dropFolderEntries } from "./folder-links";
import { ARCHIVE_GRACE_MS } from "./limits";
import { pagesByProject, replacePages } from "./pages";
import type { ProjectCreate, ProjectPatch, SourceInput } from "./schemas";
import { toDate, toMs, toMsOrNull } from "./times";
import { done, refuse, type QueryResult } from "./query-result";
import { passwordState, reviewControls, reviewWindowState } from "./share-links";
import type { TrashedProject, WorkspaceProject } from "./types";

interface ProjectRow {
  id: string;
  folder_id: string | null;
  name: string;
  source: StoredSource;
  label: string | null;
  stage: ProjectStage | null;
  stage_changed_at: Date | null;
  archived_at: Date | null;
  delete_after: Date | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  share_id: string | null;
  share_created_at: string | number | null;
  share_cursor: string | number | null;
  share_synced_at: Date | null;
  share_review_window_hours: number | null;
  share_review_ends_at: string | number | null;
  share_comments_paused_at: string | number | null;
  share_password_set_at: Date | null;
  share_client_name: string | null;
  share_invited_count: number | null;
  /** The link's open sign-off (059), all null without one. */
  signoff_id: string | null;
  signoff_name: string | null;
  signoff_note: string | null;
  signoff_comments: string | number | null;
  signoff_open: string | number | null;
  signoff_at: Date | null;
  /** Every sign-off of the project, any link's (D42). */
  signoff_count: string | number;
}

/**
 * A project row with its review link, if it has one (never the link's
 * secrets), the link's open client sign-off, and how many sign-offs the
 * project has had on any link.
 */
const SELECT = `SELECT project.id, project.folder_id, project.name, project.source, project.label,
    project.stage, project.stage_changed_at, project.archived_at, project.delete_after, project.created_at, project.updated_at, project.deleted_at,
    link.share_id, share.created_at AS share_created_at, link.cursor AS share_cursor,
    link.last_synced_at AS share_synced_at, share.review_window_hours AS share_review_window_hours,
    share.review_ends_at AS share_review_ends_at,
    share.comments_paused_at AS share_comments_paused_at,
    share.password_set_at AS share_password_set_at, share.client_name AS share_client_name,
    share.invited_count AS share_invited_count,
    signoff.id AS signoff_id, signoff.signer_name AS signoff_name, signoff.note AS signoff_note,
    signoff.comment_count AS signoff_comments, signoff.open_count AS signoff_open,
    signoff.signed_at AS signoff_at,
    (SELECT count(*) FROM review_signoffs AS counted
     WHERE counted.workspace_id = project.workspace_id AND counted.project_id = project.id)
      AS signoff_count
  FROM projects AS project
  LEFT JOIN project_share_links AS link
    ON link.workspace_id = project.workspace_id AND link.project_id = project.id
  LEFT JOIN squint_shares AS share ON share.id = link.share_id
  LEFT JOIN review_signoffs AS signoff
    ON signoff.share_id = link.share_id AND signoff.reopened_at IS NULL`;

const LIVE = "project.deleted_at IS NULL";

/** What `projects.source` holds: a page project's pages live in the `pages` table instead. */
type StoredSource = Exclude<ProjectSource, PagesSource> | Omit<PagesSource, "pages">;

/** What `projects.source` keeps: a page project's pages go to the `pages` table. */
export function storedSource(source: SourceInput): StoredSource {
  if (source.kind === "url") return { kind: "url", url: source.url };
  const { origin, fileName, referenceUrl } = source;
  return { kind: "pages", origin, fileName, ...(referenceUrl ? { referenceUrl } : {}) };
}

function toSource(stored: StoredSource, pages: Page[]): ProjectSource {
  return stored.kind === "url" ? stored : { ...stored, pages };
}

function toProject(row: ProjectRow, pages: Map<string, Page[]>): WorkspaceProject {
  const project: WorkspaceProject = {
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    source: toSource(row.source, pages.get(row.id) ?? []),
    createdAt: toMs(row.created_at),
    updatedAt: toMs(row.updated_at),
    label: row.label,
    stage: row.stage,
    stageChangedAt: toMsOrNull(row.stage_changed_at),
    archivedAt: toMsOrNull(row.archived_at),
    deleteAfter: toMsOrNull(row.delete_after),
  };
  if (row.share_id) {
    const createdAt = Number(row.share_created_at);
    project.share = {
      id: row.share_id,
      createdAt,
      cursor: Number(row.share_cursor),
      ...(row.share_synced_at ? { lastSyncedAt: toMs(row.share_synced_at) } : {}),
      ...reviewWindowState(
        reviewControls(
          createdAt,
          row.share_review_window_hours,
          row.share_review_ends_at,
          row.share_comments_paused_at,
        ),
      ),
      ...passwordState(row.share_password_set_at),
      clientName: row.share_client_name,
      invitedCount: Number(row.share_invited_count ?? 0),
      signOff: openSignOffOf(row),
      signOffCount: Number(row.signoff_count),
    };
  }
  return project;
}

/** The link's open sign-off the row joined in, or null without one. */
function openSignOffOf(row: ProjectRow) {
  if (!row.signoff_id) return null;
  return toSignOff({
    id: row.signoff_id,
    signer_name: row.signoff_name ?? "",
    note: row.signoff_note,
    comment_count: row.signoff_comments ?? 0,
    open_count: row.signoff_open ?? 0,
    signed_at: row.signoff_at ?? new Date(0),
  });
}

async function withPages(db: Queryable, workspaceId: string, rows: ProjectRow[]) {
  const pages = await pagesByProject(
    db,
    workspaceId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => toProject(row, pages));
}

/** The workspace's live projects (archived ones included), oldest first. */
export async function listProjects(
  db: Queryable,
  workspaceId: string,
): Promise<WorkspaceProject[]> {
  const { rows } = await db.query<ProjectRow>(
    `${SELECT} WHERE project.workspace_id = $1 AND ${LIVE} ORDER BY project.created_at, project.id`,
    [workspaceId],
  );
  return withPages(db, workspaceId, rows);
}

/** The workspace's trashed projects, most recently deleted first. */
export async function listTrash(db: Queryable, workspaceId: string): Promise<TrashedProject[]> {
  const { rows } = await db.query<ProjectRow>(
    `${SELECT} WHERE project.workspace_id = $1 AND project.deleted_at IS NOT NULL
     ORDER BY project.deleted_at DESC, project.id`,
    [workspaceId],
  );
  const projects = await withPages(db, workspaceId, rows);
  return projects.map((project, index) => ({
    ...project,
    deletedAt: toMs(rows[index]?.deleted_at ?? 0),
  }));
}

/** A live project of the workspace, or null (another workspace's, trashed and unknown alike). */
export async function getProject(
  db: Queryable,
  workspaceId: string,
  id: string,
): Promise<WorkspaceProject | null> {
  const { rows } = await db.query<ProjectRow>(
    `${SELECT} WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE}`,
    [workspaceId, id],
  );
  const [project] = await withPages(db, workspaceId, rows);
  return project ?? null;
}

/** Whether `id` is a live project of the workspace: the check every child route makes first. */
export async function isLiveProject(
  db: Queryable,
  workspaceId: string,
  id: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM projects AS project WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE}`,
    [workspaceId, id],
  );
  return rows.length === 1;
}

async function folderExists(db: Queryable, workspaceId: string, id: string) {
  const { rows } = await db.query("SELECT 1 FROM folders WHERE workspace_id = $1 AND id = $2", [
    workspaceId,
    id,
  ]);
  return rows.length === 1;
}

/**
 * Inserts a project and its pages; never replaces a project. Its id is
 * unique across workspaces, so `exists` doesn't say whose it is. Run inside
 * `createProject`'s transaction.
 */
async function insertProject(
  tx: Queryable,
  workspaceId: string,
  input: ProjectCreate & { updatedAt?: number },
  now: number,
): Promise<QueryResult<null>> {
  if (!(await folderExists(tx, workspaceId, input.folderId))) return refuse("unknown-folder");
  const createdAt = input.createdAt ?? now;
  const { rows } = await tx.query(
    `INSERT INTO projects (id, workspace_id, folder_id, name, source, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      input.id,
      workspaceId,
      input.folderId,
      input.name,
      JSON.stringify(storedSource(input.source)),
      toDate(createdAt),
      toDate(input.updatedAt ?? createdAt),
    ],
  );
  if (rows.length === 0) return refuse("exists");
  if (input.source.kind === "pages") {
    await replacePages(tx, workspaceId, input.id, input.source.pages);
  }
  return done(null);
}

export async function createProject(
  db: Database,
  workspaceId: string,
  input: ProjectCreate,
  now: number,
): Promise<QueryResult<WorkspaceProject>> {
  const inserted = await db.transaction((tx) => insertProject(tx, workspaceId, input, now));
  if (!inserted.ok) return inserted;
  const project = await getProject(db, workspaceId, input.id);
  return project ? done(project) : refuse("not-found");
}

/**
 * Renames, moves and/or changes the source of a live project. A new source
 * replaces its pages (a website becoming a screenshot, a page replaced), and
 * comments on no surface move onto the first page, as in the browser.
 */
export async function updateProject(
  db: Database,
  workspaceId: string,
  id: string,
  patch: ProjectPatch,
  now: number,
): Promise<QueryResult<WorkspaceProject>> {
  const updated = await db.transaction(async (tx): Promise<QueryResult<null>> => {
    const { rows } = await tx.query<{ folder_id: string | null }>(
      `SELECT project.folder_id FROM projects AS project
       WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE} FOR UPDATE`,
      [workspaceId, id],
    );
    const before = rows[0];
    if (!before) return refuse("not-found");
    if (patch.folderId && !(await folderExists(tx, workspaceId, patch.folderId))) {
      return refuse("unknown-folder");
    }
    if (patch.source) {
      await replacePages(
        tx,
        workspaceId,
        id,
        patch.source.kind === "pages" ? patch.source.pages : [],
      );
      const [first] = patch.source.kind === "pages" ? patch.source.pages : [];
      if (first) await placeFrameComments(tx, id, first.id);
    }
    await tx.query(
      `UPDATE projects SET name = COALESCE($3, name), folder_id = COALESCE($4, folder_id),
         source = COALESCE($5::jsonb, source), updated_at = $6
       WHERE workspace_id = $1 AND id = $2`,
      [
        workspaceId,
        id,
        patch.name ?? null,
        patch.folderId ?? null,
        patch.source ? JSON.stringify(storedSource(patch.source)) : null,
        toDate(now),
      ],
    );
    // Moved out of its folder: off every folder link it was on, for good (Decision 1).
    if (patch.folderId && patch.folderId !== before.folder_id) {
      await dropFolderEntries(tx, workspaceId, id);
    }
    return done(null);
  });
  if (!updated.ok) return updated;
  const project = await getProject(db, workspaceId, id);
  return project ? done(project) : refuse("not-found");
}

/** Runs one UPDATE on a live project of the workspace and returns it, or null when there's none. */
async function updateLive(
  db: Queryable,
  workspaceId: string,
  id: string,
  set: string,
  values: unknown[],
): Promise<WorkspaceProject | null> {
  const { rows } = await db.query(
    `UPDATE projects AS project SET ${set}
     WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE} RETURNING id`,
    [workspaceId, id, ...values],
  );
  return rows.length === 1 ? getProject(db, workspaceId, id) : null;
}

/**
 * Archives (or unarchives) a project: it stays, out of the main list, and is
 * due to be deleted `ARCHIVE_GRACE_MS` after it was archived. Archiving twice
 * keeps the first dates; unarchiving clears both. (SET reads the row as it was.)
 */
export function setArchived(
  db: Queryable,
  workspaceId: string,
  id: string,
  archived: boolean,
  now: number,
): Promise<WorkspaceProject | null> {
  return updateLive(
    db,
    workspaceId,
    id,
    `archived_at = CASE WHEN $3::boolean THEN COALESCE(archived_at, $4) END,
     delete_after = CASE WHEN $3::boolean THEN COALESCE(
       delete_after, COALESCE(archived_at, $4) + $5::bigint * interval '1 millisecond'
     ) END`,
    [archived, toDate(now), ARCHIVE_GRACE_MS],
  );
}

export function setLabel(
  db: Queryable,
  workspaceId: string,
  id: string,
  label: string | null,
): Promise<WorkspaceProject | null> {
  return updateLive(db, workspaceId, id, "label = $3", [label]);
}

/**
 * Sets a live project's stage, or clears it with null, and records who did it
 * (`project.stage_changed`, with the new stage). `stage_changed_at` moves only
 * when the stage does: setting the one it has changes nothing and records
 * nothing. Null for a project that isn't live here (trashed, another
 * workspace's or unknown).
 */
export async function setStage(
  db: Database,
  actor: { userId: string; workspaceId: string },
  id: string,
  stage: ProjectStage | null,
  now: number,
): Promise<WorkspaceProject | null> {
  const { workspaceId } = actor;
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ stage: ProjectStage | null }>(
      `SELECT project.stage FROM projects AS project
       WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE} FOR UPDATE`,
      [workspaceId, id],
    );
    const row = rows[0];
    if (!row) return null;
    if (row.stage === stage) return getProject(tx, workspaceId, id);
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId,
        action: "project.stage_changed",
        target: { type: "project", id },
        fields: ["stage"],
        meta: { stage },
      },
      now,
    );
    return updateLive(tx, workspaceId, id, "stage = $3, stage_changed_at = $4", [
      stage,
      toDate(now),
    ]);
  });
}

/** Moves a live project to the trash. Its share stops answering until it's restored. */
export async function trashProject(
  db: Queryable,
  workspaceId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE projects AS project SET deleted_at = $3
     WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE} RETURNING id`,
    [workspaceId, id, toDate(now)],
  );
  return rows.length === 1;
}

/** How new a page project must be for `abandonProject`: the time an upload takes, and then some. */
export const ABANDON_WINDOW_MS = 10 * 60 * 1000;

/**
 * Deletes for good a page project whose pictures never arrived: the browser
 * creates the project, then uploads its pages, and undoes the project when an
 * upload fails. Any member may (no trash switch), because it only ever takes
 * a project that holds nothing anyone made: a page project created in the
 * last `ABANDON_WINDOW_MS`, with no stored file, comment or snapshot and no
 * review link. Anything else stays, and false is answered.
 */
export async function abandonProject(
  db: Queryable,
  workspaceId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const { rows } = await db.query(
    `DELETE FROM projects AS project
     WHERE project.workspace_id = $1 AND project.id = $2 AND ${LIVE}
       AND project.source->>'kind' = 'pages' AND project.created_at > $3
       AND NOT EXISTS (SELECT 1 FROM workspace_blobs AS blob
         WHERE blob.workspace_id = $1 AND blob.project_id = project.id)
       AND NOT EXISTS (SELECT 1 FROM comments WHERE comments.project_id = project.id)
       AND NOT EXISTS (SELECT 1 FROM snapshots WHERE snapshots.project_id = project.id)
       AND NOT EXISTS (SELECT 1 FROM project_share_links AS link
         WHERE link.workspace_id = $1 AND link.project_id = project.id)
     RETURNING project.id`,
    [workspaceId, id, toDate(now - ABANDON_WINDOW_MS)],
  );
  return rows.length === 1;
}

/** Brings a trashed project back, as it was. */
export async function restoreProject(
  db: Queryable,
  workspaceId: string,
  id: string,
): Promise<WorkspaceProject | null> {
  const { rows } = await db.query(
    `UPDATE projects SET deleted_at = NULL
     WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NOT NULL RETURNING id`,
    [workspaceId, id],
  );
  return rows.length === 1 ? getProject(db, workspaceId, id) : null;
}
