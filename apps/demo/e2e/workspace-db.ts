import { Client } from "pg";
import { brandLogoPath } from "../lib/workspace/blob-paths";
import { E2E_COMPANY, e2eDatabaseUrl } from "./e2e-env";

/**
 * Direct access to the e2e workspace in the local e2e database
 * (`E2E_DATABASE_URL`, refused unless it's on this machine): its id, and an
 * empty start for each test. Content goes in through the server
 * (`squint-fixtures.ts`), as a browser would put it there.
 */

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: e2eDatabaseUrl() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

let cachedId: string | null = null;

/** The e2e company's workspace id, created by the global setup's seed. */
export async function e2eWorkspaceId(): Promise<string> {
  cachedId ??= await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "SELECT id FROM workspaces WHERE slug = $1",
      [E2E_COMPANY.slug],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("The e2e workspace isn't seeded.");
    return id;
  });
  return cachedId;
}

/**
 * Empties the workspace (folders, projects and everything in them, files,
 * share links, the invitation emails' rate limits and the ClickUp
 * connections), forgets the owner's comment name and photo and puts its brand
 * back to the seed's (name only, no logo, color or sender name), its quota
 * to the default and live websites off, so each test starts as a first visit
 * did. Accounts and sessions stay.
 */
export async function resetWorkspace(): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `TRUNCATE folders, projects, workspace_blobs, user_blobs, squint_shares,
         squint_share_invite_sends, workspace_clickup_connections, user_clickup_connections
         RESTART IDENTITY CASCADE`,
    );
    await client.query("UPDATE storage_usage SET bytes = 0, blob_count = 0");
    await client.query("UPDATE users SET name = NULL, avatar_blob_key = NULL");
    await client.query(
      `UPDATE workspaces SET name = $2, logo_blob_key = NULL, brand_color = NULL,
         from_email_name = NULL, storage_quota_bytes = DEFAULT, live_proxy_enabled = false
       WHERE slug = $1`,
      [E2E_COMPANY.slug, E2E_COMPANY.name],
    );
  });
}

/** The e2e workspace's logo row (its type and size), or null without one. */
export async function logoRow(): Promise<{ contentType: string; size: number } | null> {
  const workspaceId = await e2eWorkspaceId();
  return withClient(async (client) => {
    const { rows } = await client.query<{ content_type: string; size: string }>(
      `SELECT logo.content_type, logo.size FROM workspaces AS workspace
       JOIN workspace_blobs AS logo
         ON logo.workspace_id = workspace.id AND logo.key = workspace.logo_blob_key
       WHERE workspace.id = $1`,
      [workspaceId],
    );
    const row = rows[0];
    return row ? { contentType: row.content_type, size: Number(row.size) } : null;
  });
}

/**
 * Gives the e2e workspace a logo, and a brand color unless left out, stored as
 * the settings page will store them (a `workspace_blobs` row with no project,
 * bytes inline on the e2e server), until the next `resetWorkspace`.
 */
export async function brandWorkspace({
  color = null,
  logo,
  logoId = "e2e-logo",
}: {
  color?: string | null;
  logo: Buffer;
  logoId?: string;
}): Promise<void> {
  const workspaceId = await e2eWorkspaceId();
  const key = brandLogoPath(workspaceId, logoId);
  await withClient(async (client) => {
    await client.query(
      `INSERT INTO workspace_blobs (workspace_id, key, project_id, content_type, size, bytes)
       VALUES ($1, $2, NULL, 'image/png', $3, $4)`,
      [workspaceId, key, logo.length, logo],
    );
    await client.query("UPDATE workspaces SET logo_blob_key = $2, brand_color = $3 WHERE id = $1", [
      workspaceId,
      key,
      color,
    ]);
  });
}

/** A project `storeProjects` adds, with files of these kinds and sizes. */
export interface StoredProject {
  id: string;
  name: string;
  /** What a page project was made from; a website project without one. */
  origin?: "image" | "pdf";
  /** Archived or put in the trash at this time (ISO), as the app would have. */
  archivedAt?: string;
  trashedAt?: string;
  files: Array<{ kind: "page" | "snapshot" | "crop"; size: number }>;
}

/**
 * Adds projects holding files straight to the e2e workspace, in a folder of
 * their own: a row per file at its real path, `size` as recorded (the bytes
 * themselves are a placeholder), so the Storage page has something to weigh.
 * An archived one is due to go 30 days after `archivedAt`, as archiving sets it.
 */
export async function storeProjects(projects: StoredProject[]): Promise<void> {
  const workspaceId = await e2eWorkspaceId();
  await withClient(async (client) => {
    await client.query(
      `INSERT INTO folders (workspace_id, id, parent_id, name) VALUES ($1, 'stored', NULL, 'Stored')
       ON CONFLICT DO NOTHING`,
      [workspaceId],
    );
    for (const project of projects) {
      const source = project.origin
        ? { kind: "pages", origin: project.origin, fileName: `${project.id}.${project.origin}` }
        : { kind: "url", url: "https://example.com/" };
      await client.query(
        `INSERT INTO projects (id, workspace_id, folder_id, name, source, archived_at, delete_after,
           deleted_at)
         VALUES ($1, $2, 'stored', $3, $4, $5::timestamptz, $5::timestamptz + interval '30 days',
           $6::timestamptz)`,
        [
          project.id,
          workspaceId,
          project.name,
          JSON.stringify(source),
          project.archivedAt ?? null,
          project.trashedAt ?? null,
        ],
      );
      await storeFiles(client, workspaceId, project.id, project.files);
    }
  });
}

async function storeFiles(
  client: Client,
  workspaceId: string,
  projectId: string,
  files: StoredProject["files"],
) {
  for (const [index, file] of files.entries()) {
    await client.query(
      `INSERT INTO workspace_blobs (workspace_id, key, project_id, content_type, size, bytes)
       VALUES ($1, $2, $3, 'image/png', $4, $5)`,
      [
        workspaceId,
        `ws/${workspaceId}/project/${projectId}/${file.kind}/f${index}`,
        projectId,
        file.size,
        Buffer.from([0]),
      ],
    );
  }
}

/** Adds files to a project the server made (one `shareWorkspaceProject` made, say). */
export async function storeFilesFor(
  projectId: string,
  files: StoredProject["files"],
): Promise<void> {
  const workspaceId = await e2eWorkspaceId();
  await withClient((client) => storeFiles(client, workspaceId, projectId, files));
}

/** Sets the e2e workspace's storage quota, until the next `resetWorkspace`. */
export async function setStorageQuota(bytes: number): Promise<void> {
  const workspaceId = await e2eWorkspaceId();
  await withClient((client) =>
    client.query("UPDATE workspaces SET storage_quota_bytes = $2 WHERE id = $1", [
      workspaceId,
      bytes,
    ]),
  );
}

/** Every account's id: none may reach a guest. */
export async function userIds(): Promise<string[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>("SELECT id FROM users");
    return rows.map((row) => row.id);
  });
}

/** How many rows of `table` belong to the e2e workspace (its projects' rows, for project tables). */
export async function workspaceRows(
  table: "projects" | "comments" | "snapshots" | "workspace_blobs",
): Promise<number> {
  const workspaceId = await e2eWorkspaceId();
  return withClient(async (client) => {
    const scoped =
      table === "projects" || table === "workspace_blobs"
        ? `SELECT count(*)::int AS count FROM ${table} WHERE workspace_id = $1`
        : `SELECT count(*)::int AS count FROM ${table} AS row
           JOIN projects AS project ON project.id = row.project_id WHERE project.workspace_id = $1`;
    const { rows } = await client.query<{ count: number }>(scoped, [workspaceId]);
    return rows[0]?.count ?? 0;
  });
}

/** A share's workspace and deletion date: null `expiresAt` means it no longer deletes itself. */
export async function shareRow(
  shareId: string,
): Promise<{ workspaceId: string | null; expiresAt: string | null } | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ workspace_id: string | null; expires_at: string | null }>(
      "SELECT workspace_id, expires_at FROM squint_shares WHERE id = $1",
      [shareId],
    );
    const row = rows[0];
    return row ? { workspaceId: row.workspace_id, expiresAt: row.expires_at } : null;
  });
}

/**
 * A project `id` in another workspace (made once, kept across tests until
 * `resetWorkspace` empties projects), as an import from another account
 * would leave it.
 */
export async function addProjectElsewhere(id: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO workspaces (slug, name) VALUES ('e2e-elsewhere', 'Elsewhere')
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    );
    const workspaceId = rows[0]?.id;
    await client.query(
      `INSERT INTO folders (workspace_id, id, parent_id, name) VALUES ($1, 'elsewhere', NULL, 'Elsewhere')
       ON CONFLICT DO NOTHING`,
      [workspaceId],
    );
    await client.query(
      `INSERT INTO projects (id, workspace_id, folder_id, name, source)
       VALUES ($1, $2, 'elsewhere', 'Theirs', '{"kind":"url","url":"https://example.com/"}')`,
      [id, workspaceId],
    );
  });
}

/**
 * A comment a client posted on the review link of `projectId` (a project of the e2e workspace
 * with a link), as the link's comment route stores it: past the owner's pull position, so it
 * waits there until the project is opened and pulls it.
 */
export async function addWaitingClientComment(
  projectId: string,
  comment: { id: string; body: string; author: string; createdAt: number },
): Promise<void> {
  const workspaceId = await e2eWorkspaceId();
  await withClient(async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO squint_share_comments (share_id, id, data, origin)
       SELECT link.share_id, $3, $4::jsonb, 'client' FROM project_share_links AS link
       WHERE link.workspace_id = $1 AND link.project_id = $2`,
      [
        workspaceId,
        projectId,
        comment.id,
        JSON.stringify({
          ...comment,
          x: 40,
          y: 30,
          status: "active",
          updatedAt: comment.createdAt,
        }),
      ],
    );
    if (rowCount !== 1) throw new Error(`${projectId} has no review link.`);
  });
}

/**
 * Guests' `reaction` on a comment of the e2e workspace, one per key, as the owner's sync copies
 * them in from a review link: someone other than the viewer, live from now.
 */
export async function addClientReactions(
  projectId: string,
  commentId: string,
  reaction: string,
  keys: readonly string[],
): Promise<void> {
  await withClient(async (client) => {
    for (const key of keys) {
      await client.query(
        `INSERT INTO comment_reactions
           (project_id, comment_id, reaction, origin, actor_key, actor_name, source_share_id)
         VALUES ($1, $2, $3, 'client', $4, $5, 'e2e-link')`,
        [projectId, commentId, reaction, key, `Guest ${key}`],
      );
    }
  });
}

/** Makes a project's review link `hours` older, as if it had been created that long before. */
export async function ageShareLink(projectId: string, hours: number): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      "UPDATE squint_shares SET created_at = created_at - $2::bigint WHERE project_id = $1",
      [projectId, hours * 60 * 60 * 1000],
    );
  });
}

/** A project's review link window as the server keeps it: hours, null for no limit. */
export async function shareWindowHours(projectId: string): Promise<number | null | undefined> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ review_window_hours: number | null }>(
      "SELECT review_window_hours FROM squint_shares WHERE project_id = $1",
      [projectId],
    );
    return rows[0]?.review_window_hours;
  });
}

/** Turns live websites on or off for the e2e workspace, as the admin panel's row menu does. */
export async function setLiveWebsites(on: boolean): Promise<void> {
  await withClient((client) =>
    client.query("UPDATE workspaces SET live_proxy_enabled = $2 WHERE slug = $1", [
      E2E_COMPANY.slug,
      on,
    ]),
  );
}

/** Ends every live website session now, as eight hours passing would. */
export async function expireLiveTickets(): Promise<void> {
  await withClient((client) =>
    client.query("UPDATE live_tickets SET expires_at = created_at + interval '1 millisecond'"),
  );
}

/** How many live website sessions the database holds. */
export async function liveTicketCount(): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ count: string }>("SELECT count(*) FROM live_tickets");
    return Number(rows[0]?.count ?? 0);
  });
}
