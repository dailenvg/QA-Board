import { audit } from "../account/audit";
import type { CaptureAccess } from "../capture/capture-access";
import type { Database } from "../db/database";
import {
  captureUsesSiteAccess,
  liveLocalUpstream,
  projectAuthKey,
  type LiveEnv,
} from "../live/live-config";
import {
  headerNameProblem,
  isAuthorizationHeader,
  SITE_ACCESS_KINDS,
  SITE_ACCESS_VALUE_SCHEMAS,
  siteAccessOriginOf,
  type SiteAccess,
  type SiteAccessChange,
  type SiteAccessEntry,
  type SiteAccessKind,
  type SiteAccessValues,
} from "../live/site-access-schema";
import type { Queryable } from "../share/migrate";
import { openSecret, sealSecret, siteAccessKey, type SealKey } from "./sealed-secrets";

/**
 * A website project's site access (071, D7, D8, D36, D37): per kind, sealed
 * under `PROJECT_AUTH_KEY` and bound to its project, kind and the origin it
 * was saved for, written by members and never read back by them. Opened only
 * server-side, for the proxy, the mint's site check and local capture, only
 * while it applies (`usableSiteAccess`), and only while that origin is still
 * the project's own (§4.5): a project moved to another site sends its old
 * access nowhere. Nothing here logs a value.
 */

/**
 * What a sealed row is bound to (AAD): a row copied to another project or
 * kind, or with its `origin` column edited, won't open.
 */
export function siteAccessContext(projectId: string, kind: SiteAccessKind, origin: string): string {
  return `project-site-access:${projectId}:${kind}:${origin}`;
}

/** The key site access is sealed with here; null without a usable `PROJECT_AUTH_KEY` (D7, N3). */
export function siteAccessKeyOf(env: LiveEnv = process.env): SealKey | null {
  const key = projectAuthKey(env);
  return key ? siteAccessKey(key) : null;
}

/** Why a project's site access can't be read or changed (the route's 404, 403, 422 and 503). */
export type SiteAccessRefusal =
  | "not-found"
  /** Live websites are off for the workspace (D37). */
  | "live-off"
  | "not-a-website"
  /** An http project (F6, D20). */
  | "https-only"
  /** No usable `PROJECT_AUTH_KEY`. */
  | "unavailable";

export interface SiteAccessTarget {
  projectId: string;
  /** The project's address, as saved. */
  url: string;
  /** Its origin (`siteAccessOriginOf`): the one saved access is used for, and saved for. */
  origin: string;
  key: SealKey;
}

/** What opens a project's saved rows: the project, its origin now, and the key. */
export type SiteAccessReader = Pick<SiteAccessTarget, "projectId" | "origin" | "key">;

/**
 * The workspace's live (not trashed) project, if site access applies to it
 * now: live websites on (D37), a website project over https (F6), and a
 * usable key. Checked in that order.
 */
export async function siteAccessTarget(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  env: LiveEnv = process.env,
): Promise<SiteAccessTarget | SiteAccessRefusal> {
  const { rows } = await db.query<{ source: { kind?: string; url?: string }; live: boolean }>(
    `SELECT project.source, workspace.live_proxy_enabled AS live
     FROM projects AS project JOIN workspaces AS workspace ON workspace.id = project.workspace_id
     WHERE project.workspace_id = $1 AND project.id = $2 AND project.deleted_at IS NULL`,
    [workspaceId, projectId],
  );
  const row = rows[0];
  if (!row) return "not-found";
  if (!row.live) return "live-off";
  const { url } = row.source;
  if (row.source.kind !== "url" || typeof url !== "string") return "not-a-website";
  const origin = siteAccessOriginOf(url, liveLocalUpstream(env));
  if (!origin) return "https-only";
  const key = siteAccessKeyOf(env);
  return key ? { projectId, url, origin, key } : "unavailable";
}

interface AccessRow {
  kind: SiteAccessKind;
  origin: string;
  sealed: string;
  updated_at: Date | string;
  updated_by: string | null;
}

/**
 * One kind's value, or null when it can't be used: saved for another origin
 * than the project's now, sealed under another key (or for another origin
 * than its column says), or not a value of its kind.
 */
function opened<Kind extends SiteAccessKind>(
  kind: Kind,
  row: Pick<AccessRow, "origin" | "sealed">,
  reader: SiteAccessReader,
): SiteAccessValues[Kind] | null {
  if (row.origin !== reader.origin) return null;
  try {
    const context = siteAccessContext(reader.projectId, kind, reader.origin);
    const plain = openSecret(row.sealed, context, reader.key);
    const parsed = SITE_ACCESS_VALUE_SCHEMAS[kind].safeParse(JSON.parse(plain));
    return parsed.success ? (parsed.data as SiteAccessValues[Kind]) : null;
  } catch {
    return null;
  }
}

async function accessRows(db: Queryable, projectId: string, lock = false): Promise<AccessRow[]> {
  const { rows } = await db.query<AccessRow>(
    `SELECT kind, origin, sealed, updated_at, updated_by FROM project_site_access
     WHERE project_id = $1 ORDER BY kind${lock ? " FOR UPDATE" : ""}`,
    [projectId],
  );
  return rows;
}

/**
 * Saved kinds, as the dialog shows them (D36): never a value, only a custom
 * header's name. One saved for another origin isn't `readable`, so the
 * dialog asks for it again (Needs re-entering).
 */
export async function listSiteAccess(
  db: Queryable,
  reader: SiteAccessReader,
): Promise<SiteAccessEntry[]> {
  const { rows } = await db.query<AccessRow & { name: string | null }>(
    `SELECT access.kind, access.origin, access.sealed, access.updated_at, users.name
     FROM project_site_access AS access LEFT JOIN users ON users.id = access.updated_by
     WHERE access.project_id = $1`,
    [reader.projectId],
  );
  return SITE_ACCESS_KINDS.flatMap((kind) => {
    const row = rows.find((entry) => entry.kind === kind);
    if (!row) return [];
    const value = opened(kind, row, reader);
    const headerName =
      kind === "header" && value && "name" in value ? { headerName: value.name } : {};
    return [
      {
        kind,
        updatedAt: new Date(row.updated_at).getTime(),
        updatedBy: row.name,
        readable: value !== null,
        ...headerName,
      },
    ];
  });
}

/** Every kind that opens for the project's origin now, for the proxy, the site check and local capture. */
export async function openSiteAccess(db: Queryable, reader: SiteAccessReader): Promise<SiteAccess> {
  const access: SiteAccess = {};
  for (const row of await accessRows(db, reader.projectId)) {
    const value = opened(row.kind, row, reader);
    if (value) Object.assign(access, { [row.kind]: value });
  }
  return access;
}

/**
 * The project's site access when it applies (D37, D20): live websites on for
 * the workspace (`liveOn`), a usable key, and `siteUrl` (the project's
 * address now) over https (or the e2e stub). Only what was saved for that
 * origin. Null otherwise, or when nothing is saved that opens.
 */
export async function usableSiteAccess(
  db: Queryable,
  target: { projectId: string; siteUrl: string; liveOn: boolean },
  env: LiveEnv = process.env,
): Promise<SiteAccess | null> {
  if (!target.liveOn) return null;
  const origin = siteAccessOriginOf(target.siteUrl, liveLocalUpstream(env));
  const key = siteAccessKeyOf(env);
  if (!origin || !key) return null;
  const access = await openSiteAccess(db, { projectId: target.projectId, origin, key });
  return Object.keys(access).length > 0 ? access : null;
}

/**
 * What a capture this server runs of a workspace's project gets for
 * `captureUrl` (D38; a member's, `/api/capture`): the project's site access
 * when it applies (`siteAccessTarget`), only for the project's own origin, and
 * only when the capture isn't sent to `SQUINT_CAPTURE_URL`. Null otherwise, or
 * when nothing saved opens.
 */
export async function memberCaptureAccess(
  db: Queryable,
  workspaceId: string,
  projectId: string,
  captureUrl: URL,
  env: LiveEnv = process.env,
): Promise<CaptureAccess | null> {
  if (!captureUsesSiteAccess(env)) return null;
  const target = await siteAccessTarget(db, workspaceId, projectId, env);
  if (typeof target === "string" || target.origin !== captureUrl.origin) return null;
  const access = await openSiteAccess(db, target);
  return Object.keys(access).length > 0 ? { origin: target.origin, access } : null;
}

/** A guest's capture through the review link (`captureForClient`): its project's, as a member's. */
export async function shareCaptureAccess(
  db: Queryable,
  shareId: string,
  captureUrl: URL,
  env: LiveEnv = process.env,
): Promise<CaptureAccess | null> {
  const { rows } = await db.query<{ workspace_id: string | null; project_id: string | null }>(
    "SELECT workspace_id, project_id FROM squint_shares WHERE id = $1",
    [shareId],
  );
  const row = rows[0];
  if (!row?.workspace_id || !row.project_id) return null;
  return memberCaptureAccess(db, row.workspace_id, row.project_id, captureUrl, env);
}

/** Why a change can't be saved, beyond its shape (`siteAccessPutSchema`). */
export type SiteAccessConflict =
  /** A custom header Squint keeps for itself (`headerNameProblem`). */
  | "header-denied"
  /** A custom Authorization header beside a username and password, which use it. */
  | "authorization-conflict";

/**
 * Whether the change leaves a username and password beside a custom
 * Authorization header, counting what's saved and usable for the kinds it
 * leaves out. A saved kind that can't be used (another origin, another key)
 * is never sent, so it can't conflict: it would have to be saved again here,
 * and then this check counts it.
 */
function conflictOf(
  change: SiteAccessChange,
  saved: readonly AccessRow[],
  reader: SiteAccessReader,
): SiteAccessConflict | null {
  const header = change.header && "set" in change.header ? change.header.set : null;
  if (header && headerNameProblem(header.name, false) === "denied") return "header-denied";
  const savedOf = <Kind extends SiteAccessKind>(kind: Kind) => {
    const row = saved.find((entry) => entry.kind === kind);
    return row ? opened(kind, row, reader) : null;
  };
  const basicSet = change.basic === undefined ? savedOf("basic") !== null : "set" in change.basic;
  const headerName = change.header === undefined ? savedOf("header")?.name : header?.name;
  return basicSet && headerName && isAuthorizationHeader(headerName)
    ? "authorization-conflict"
    : null;
}

export interface Actor {
  userId: string;
  workspaceId: string;
}

/** Which kinds a change set and cleared; a clear of a kind that wasn't saved isn't one. */
export interface AppliedChange {
  set: SiteAccessKind[];
  cleared: SiteAccessKind[];
}

async function auditKinds(
  tx: Queryable,
  actor: Actor,
  projectId: string,
  action: "project.site_access_set" | "project.site_access_cleared",
  kinds: readonly SiteAccessKind[],
  now: number,
): Promise<void> {
  if (kinds.length === 0) return;
  await audit(
    tx,
    {
      actorUserId: actor.userId,
      workspaceId: actor.workspaceId,
      action,
      target: { type: "project", id: projectId },
      fields: [],
      meta: { kinds },
    },
    now,
  );
}

/**
 * Applies one dialog Save (D36, F12) in one transaction: each kind in the
 * change is set (for the project's origin now) or cleared, each one left out
 * kept as it is, so one saved for another origin stays unused rather than
 * being sealed again for this one. Audited with the kinds only, never a value
 * (`project.site_access_set`, `_cleared`). Refused, with nothing written, for
 * a conflict the shape can't catch.
 */
export async function applySiteAccess(
  db: Database,
  actor: Actor,
  target: SiteAccessTarget,
  change: SiteAccessChange,
  now: number,
): Promise<AppliedChange | SiteAccessConflict> {
  const { projectId, origin, key } = target;
  return db.transaction(async (tx) => {
    await tx.query("SELECT id FROM projects WHERE id = $1 FOR UPDATE", [projectId]);
    const saved = await accessRows(tx, projectId, true);
    const conflict = conflictOf(change, saved, target);
    if (conflict) return conflict;
    const applied: AppliedChange = { set: [], cleared: [] };
    for (const kind of SITE_ACCESS_KINDS) {
      const kindChange = change[kind];
      if (!kindChange) continue;
      if ("set" in kindChange) {
        const sealed = sealSecret(
          JSON.stringify(kindChange.set),
          siteAccessContext(projectId, kind, origin),
          key,
        );
        await tx.query(
          `INSERT INTO project_site_access (project_id, kind, origin, sealed, updated_at, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (project_id, kind)
           DO UPDATE SET origin = $3, sealed = $4, updated_at = $5, updated_by = $6`,
          [projectId, kind, origin, sealed, new Date(now), actor.userId],
        );
        applied.set.push(kind);
      } else if (saved.some((row) => row.kind === kind)) {
        await tx.query("DELETE FROM project_site_access WHERE project_id = $1 AND kind = $2", [
          projectId,
          kind,
        ]);
        applied.cleared.push(kind);
      }
    }
    await auditKinds(tx, actor, projectId, "project.site_access_set", applied.set, now);
    await auditKinds(tx, actor, projectId, "project.site_access_cleared", applied.cleared, now);
    return applied;
  });
}

/** Remove site access (W18): every kind; audited with the kinds there were. */
export async function removeSiteAccess(
  db: Database,
  actor: Actor,
  projectId: string,
  now: number,
): Promise<SiteAccessKind[]> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ kind: SiteAccessKind }>(
      "DELETE FROM project_site_access WHERE project_id = $1 RETURNING kind",
      [projectId],
    );
    const kinds = SITE_ACCESS_KINDS.filter((kind) => rows.some((row) => row.kind === kind));
    await auditKinds(tx, actor, projectId, "project.site_access_cleared", kinds, now);
    return kinds;
  });
}
