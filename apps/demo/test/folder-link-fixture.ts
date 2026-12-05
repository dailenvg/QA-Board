import type { Database } from "@/lib/db/database";
import { inlineBackend } from "@/lib/share/blob-backend";
import { folderEntryKey } from "@/lib/share/folder-entries";
import { folderEntryToken } from "@/lib/share/folder-token";
import { createPostgresStore } from "@/lib/share/postgres-store";
import type { ShareServices } from "@/lib/share/server";
import { createShare } from "@/lib/share/service";
import type { ShareState } from "@/lib/share/types";
import { addFolderEntries, createFolderLink, getFolderLink } from "@/lib/workspace/folder-links";
import { createProject } from "@/lib/workspace/projects";
import { attachShare } from "@/lib/workspace/share-links";
import { STATE } from "./share-fixture";
import { seat, TEST_AUTH_SECRET, URL_PROJECT, type Seat } from "./workspace-fixture";

/**
 * A workspace with folder links (4b-4 §5), made as the team API makes them, for the folder link
 * tests. Call `vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET)` first: links are sealed, and entry
 * keys and guest passes derived, from the environment's secret, as the routes do.
 */

/** A project's review link, as made in a member's browser and attached. */
export interface Linked {
  shareId: string;
  token: string;
  ownerKey: string;
}

export interface FolderWorld {
  db: Database;
  services: ShareServices;
  owner: Seat;
  actor: { userId: string; workspaceId: string };
}

/** The world's folders, by id: named apart from their ids, so a test can tell a name from an id. */
export const FOLDERS = [
  ["f1", "Spring launch"],
  ["f2", "Archive"],
] as const;

/** A workspace (`slug`) with folders f1 and f2 (`FOLDERS`), ready for projects and links. */
export async function folderWorld(
  db: Database,
  slug: string,
  { notify = false }: { notify?: boolean } = {},
): Promise<FolderWorld> {
  const owner = await seat(db, slug);
  for (const [id, name] of FOLDERS) {
    await db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, $2, $3)", [
      owner.workspaceId,
      id,
      name,
    ]);
  }
  const store = createPostgresStore(db, false, { notify: () => notify });
  return {
    db,
    services: { store, blobs: inlineBackend },
    owner,
    actor: { userId: owner.userId, workspaceId: owner.workspaceId },
  };
}

/** The project's share copy: its name as the link has it, with nothing on it yet. */
export const sharedState = (name: string): ShareState => ({
  ...STATE,
  project: { ...STATE.project, name },
  comments: [],
  replies: [],
  snapshots: [],
});

/** A website project `id` in `folderId`, named `Project <id>`. */
export function addProject(world: FolderWorld, id: string, folderId = "f1") {
  return createProject(world.db, world.owner.workspaceId, URL_PROJECT(id, folderId), Date.now());
}

/** A new review link for the project, made now and attached (replacing any it had). */
export async function linkProject(
  world: FolderWorld,
  projectId: string,
  state: ShareState = sharedState(`Project ${projectId}`),
): Promise<Linked> {
  const created = await createShare(world.services, state, Date.now());
  const { shareId, token, ownerKey } = created;
  const attached = await world.db.transaction((tx) =>
    attachShare(tx, world.owner.workspaceId, projectId, { shareId, token, ownerKey }, Date.now()),
  );
  if (!attached.ok) throw new Error(`attach refused: ${attached.reason}`);
  return { shareId, token, ownerKey };
}

/** Replaces the project's review link: the old share revoked, a new one attached. */
export async function replaceLink(
  world: FolderWorld,
  projectId: string,
  old: Linked,
  state?: ShareState,
): Promise<Linked> {
  await world.services.store.remove(old.shareId);
  return linkProject(world, projectId, state);
}

/** The folder's guest link, made through the team API's code; its id and token. */
export async function createLink(world: FolderWorld, folderId = "f1") {
  const created = await createFolderLink(world.db, world.actor, folderId, Date.now());
  if (!created.ok) throw new Error(`create refused: ${created.reason}`);
  const link = await getFolderLink(world.db, world.owner.workspaceId, folderId, Date.now());
  if (!link) throw new Error("no link");
  return { id: link.id, token: link.token };
}

/** Adds projects to the folder's link, each with the share given. */
export async function addEntries(
  world: FolderWorld,
  entries: Array<{ projectId: string; shareId: string }>,
  folderId = "f1",
) {
  const results = await addFolderEntries(world.db, world.actor, folderId, entries, Date.now());
  if (!results) throw new Error("no link");
  return Object.fromEntries(results.map((result) => [result.projectId, result.outcome]));
}

/** A project's token on a folder link, as the listing links to it. */
export function entryTokenOf(link: { id: string; token: string }, shareId: string): string {
  return folderEntryToken(link.token, folderEntryKey(link.id, shareId, TEST_AUTH_SECRET));
}
