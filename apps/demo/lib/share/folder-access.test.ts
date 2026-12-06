import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import {
  addEntries,
  addProject,
  createLink,
  entryTokenOf,
  folderWorld,
  linkProject,
  replaceLink,
  sharedState,
  type FolderWorld,
} from "@/test/folder-link-fixture";
import { seedLogo } from "@/test/brand-fixture";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import * as unlockRoute from "@/app/api/s/[token]/unlock/route";
import { routeFetch } from "@/test/route-fetch";
import { memberSeat, PNG, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { listFolderLinks, removeFolderEntry, revokeFolderLink } from "../workspace/folder-links";
import { restoreProject, setArchived, trashProject, updateProject } from "../workspace/projects";
import { changeSharePassword, changeShareSettings } from "../workspace/share-links";
import { clientAccess, folderAccess } from "./folder-access";
import { folderClientView } from "./folder-listing";
import { issueGuestPass } from "./guest-pass";
import {
  folderInvitationOf,
  invitationCard,
  invitationOf,
  isGuestSharePaused,
  openGuestFolder,
  openGuestShare,
} from "./guest-share";
import { migrate } from "./migrate";
import { addClientComment, applyChanges, clientView } from "./service";
import type { ClientView, FolderClientView, ShareRecord } from "./types";

/**
 * The folder link's resolver matrix (4b-4 PR 6a): which projects a folder link opens, and what
 * its guests see, on PGlite and, with TEST_DATABASE_URL, on Postgres. Everything that isn't an
 * entry by the rule answers as an unknown token does.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null, notify: false }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/share/server", async (importOriginal) => {
  const { createPostgresStore } = await import("./postgres-store");
  const { inlineBackend } = await import("./blob-backend");
  return {
    ...(await importOriginal<typeof ShareServerModule>()),
    shareServices: () =>
      Promise.resolve({
        store: createPostgresStore(holder.db as Database, false, { notify: () => holder.notify }),
        blobs: inlineBackend,
      }),
  };
});

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const databases: Array<[string, () => Promise<Database>]> = [
  [
    "PGlite",
    async () => {
      const db = adaptPglite(new PGlite());
      await migrate(db);
      return db;
    },
  ],
  ...(TEST_DATABASE_URL
    ? [
        [
          "Postgres",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string);
            closers.push(() => fresh.close());
            await migrate(fresh.db);
            return fresh.db;
          },
        ] as [string, () => Promise<Database>],
      ]
    : []),
];

const guestFetch = routeFetch();
const get = (path: string, cookie?: string) =>
  guestFetch(path, cookie ? { headers: { cookie } } : undefined);

/** What the guest's view route answers for `token`: its status, and the view when it opens. */
async function viewOf(token: string, cookie?: string) {
  const response = await get(`/api/s/${token}`, cookie);
  return {
    status: response.status,
    body: (await response.json()) as ClientView & { error?: string },
  };
}

async function listOf(token: string) {
  const response = await get(`/api/s/${token}/folder`);
  return { status: response.status, body: (await response.json()) as FolderClientView };
}

const keysOf = (view: FolderClientView) => view.entries.map((entry) => entry.name);

/** Every id of `world`'s rows that must never reach a guest. */
async function idsOf(world: FolderWorld): Promise<string[]> {
  const { rows } = await world.db.query<{ id: string }>(
    `SELECT id FROM projects UNION ALL SELECT id FROM squint_shares
     UNION ALL SELECT id FROM folder_share_links UNION ALL SELECT id FROM folders
     UNION ALL SELECT id::text FROM workspaces`,
  );
  return rows.map((row) => row.id);
}

describe.each(databases)("folder link resolver (%s)", (_name, make) => {
  let world: FolderWorld;

  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    holder.notify = false;
    holder.db = await make();
    world = await folderWorld(holder.db, "acme");
    await addProject(world, "p1");
    await addProject(world, "p2");
  });

  it("opens only the projects added to it; a linked project with no entry is a 404", async () => {
    const one = await linkProject(world, "p1");
    const two = await linkProject(world, "p2");
    const link = await createLink(world);
    expect((await listOf(link.token)).body.entries).toEqual([]);
    expect(await addEntries(world, [{ projectId: "p1", shareId: one.shareId }])).toEqual({
      p1: "added",
    });
    expect(keysOf((await listOf(link.token)).body)).toEqual(["Project p1"]);
    const opened = await viewOf(entryTokenOf(link, one.shareId));
    expect(opened.status).toBe(200);
    expect(opened.body.project.name).toBe("Project p1");
    expect(opened.body.folder).toEqual({ name: "Spring launch", entries: 1 });
    expect((await viewOf(entryTokenOf(link, two.shareId))).status).toBe(404);
    // The project link's own token still opens its project, folder or not.
    expect((await viewOf(two.token)).status).toBe(200);
  });

  it("never adds a project moved in, and drops one moved out for good, even moved back", async () => {
    const one = await linkProject(world, "p1");
    await addProject(world, "p3", "f2");
    const three = await linkProject(world, "p3");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const now = Date.now();
    await updateProject(world.db, world.owner.workspaceId, "p3", { folderId: "f1" }, now);
    expect(keysOf((await listOf(link.token)).body)).toEqual(["Project p1"]);
    expect((await viewOf(entryTokenOf(link, three.shareId))).status).toBe(404);
    await updateProject(world.db, world.owner.workspaceId, "p1", { folderId: "f2" }, now);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    await updateProject(world.db, world.owner.workspaceId, "p1", { folderId: "f1" }, now);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    expect((await listOf(link.token)).body.entries).toEqual([]);
    // A rename or any other change that keeps the folder keeps the entry.
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await updateProject(world.db, world.owner.workspaceId, "p1", { name: "Renamed" }, now);
    await updateProject(world.db, world.owner.workspaceId, "p1", { folderId: "f1" }, now);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(200);
  });

  it("drops an entry pinned to a replaced share, which the team sees as link-replaced", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const replaced = await replaceLink(world, "p1", one);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    expect((await viewOf(entryTokenOf(link, replaced.shareId))).status).toBe(404);
    const team = await call("GET", `/api/w/${world.owner.workspaceId}/folders/f1/share-link`, {
      cookie: world.owner.cookie,
    });
    const body = (await team.json()) as { entries: unknown[]; pending: unknown[] };
    expect(body.entries).toEqual([]);
    expect(body.pending).toContainEqual(
      expect.objectContaining({ projectId: "p1", reason: "not-added", shareId: replaced.shareId }),
    );
  });

  it("answers link-replaced for an entry row pinned to another share, and keeps the row", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    // Replacing a link revokes the old share, and its entry goes with it (above). A row left on
    // a share that's no longer the project's link (its link row gone, the share kept) shows as
    // link-replaced, and never opens.
    await world.db.query("DELETE FROM project_share_links WHERE project_id = 'p1'");
    const fresh = await linkProject(world, "p1");
    const { rows } = await world.db.query(
      "SELECT share_id FROM folder_share_entries WHERE project_id = 'p1'",
    );
    expect(rows).toEqual([{ share_id: one.shareId }]);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    const team = await call("GET", `/api/w/${world.owner.workspaceId}/folders/f1/share-link`, {
      cookie: world.owner.cookie,
    });
    expect(((await team.json()) as { pending: unknown[] }).pending).toContainEqual(
      expect.objectContaining({ projectId: "p1", reason: "link-replaced", shareId: fresh.shareId }),
    );
  });

  it("adds only for links.manage, and only a project in the folder (not-in-folder, unlinked)", async () => {
    const one = await linkProject(world, "p1");
    await createLink(world);
    const base = `/api/w/${world.owner.workspaceId}/folders/f1/share-link`;
    const member = await memberSeat(world.db, world.owner.workspaceId, []);
    const refused = await call("PUT", `${base}/entries`, {
      cookie: member.cookie,
      body: { entries: [{ projectId: "p1", shareId: one.shareId }] },
    });
    expect(refused.status).toBe(403);
    for (const [method, path] of [
      ["POST", base],
      ["DELETE", base],
      ["DELETE", `${base}/entries/p1`],
    ] as const) {
      expect((await call(method, path, { cookie: member.cookie })).status, path).toBe(403);
    }
    await addProject(world, "p3", "f2");
    const three = await linkProject(world, "p3");
    const answered = await call("PUT", `${base}/entries`, {
      cookie: world.owner.cookie,
      body: {
        entries: [
          { projectId: "p3", shareId: three.shareId },
          { projectId: "p2", shareId: one.shareId },
          { projectId: "nope", shareId: one.shareId },
          { projectId: "p1", shareId: one.shareId },
        ],
      },
    });
    expect(await answered.json()).toEqual({
      results: [
        { projectId: "p3", outcome: "not-in-folder" },
        { projectId: "p2", outcome: "unlinked" },
        { projectId: "nope", outcome: "not-in-folder" },
        { projectId: "p1", outcome: "added" },
      ],
    });
    const twice = await call("PUT", `${base}/entries`, {
      cookie: world.owner.cookie,
      body: {
        entries: [
          { projectId: "p1", shareId: one.shareId },
          { projectId: "p1", shareId: one.shareId },
        ],
      },
    });
    expect(twice.status).toBe(400);
  });

  it("refuses a stale Add view, an Undo after a replace and another project's share (B1)", async () => {
    const one = await linkProject(world, "p1");
    const two = await linkProject(world, "p2");
    const link = await createLink(world);
    // Stale Add view: the member saw S1; the link was replaced by S2 for another client.
    const replaced = await replaceLink(world, "p1", one);
    await changeShareSettings(
      world.db,
      world.actor,
      "p1",
      { clientName: "Other Client" },
      Date.now(),
    );
    expect(await addEntries(world, [{ projectId: "p1", shareId: one.shareId }])).toEqual({
      p1: "link-replaced",
    });
    const rows = async () =>
      (await world.db.query("SELECT project_id FROM folder_share_entries")).rows;
    expect(await rows()).toEqual([]);
    expect((await viewOf(entryTokenOf(link, replaced.shareId))).status).toBe(404);
    // Another project's share.
    expect(await addEntries(world, [{ projectId: "p2", shareId: replaced.shareId }])).toEqual({
      p2: "link-replaced",
    });
    // Undo after a replace: Remove on S, the link replaced by S', then the removed pair again.
    expect(await addEntries(world, [{ projectId: "p2", shareId: two.shareId }])).toEqual({
      p2: "added",
    });
    const removed = await removeFolderEntry(world.db, world.actor, "f1", "p2", Date.now());
    expect(removed).toEqual({ shareId: two.shareId });
    await replaceLink(world, "p2", two);
    expect(await addEntries(world, [{ projectId: "p2", shareId: two.shareId }])).toEqual({
      p2: "link-replaced",
    });
    expect(await rows()).toEqual([]);
    // The matching pair.
    expect(await addEntries(world, [{ projectId: "p1", shareId: replaced.shareId }])).toEqual({
      p1: "added",
    });
  });

  it("gives back the same entry key after Remove then Undo, and a new one for a new link", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const first = (await listOf(link.token)).body.entries[0]?.key;
    expect((await listOf(link.token)).body.entries[0]?.key).toBe(first);
    const removed = await call(
      "DELETE",
      `/api/w/${world.owner.workspaceId}/folders/f1/share-link/entries/p1`,
      { cookie: world.owner.cookie },
    );
    expect(await removed.json()).toEqual({ shareId: one.shareId });
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    expect((await listOf(link.token)).body.entries[0]?.key).toBe(first);
    const replaced = await replaceLink(world, "p1", one);
    await addEntries(world, [{ projectId: "p1", shareId: replaced.shareId }]);
    const second = (await listOf(link.token)).body.entries[0]?.key;
    expect(second).not.toBe(first);
    const { rows } = await world.db.query<{ entry_key: string; share_id: string }>(
      "SELECT entry_key, share_id FROM folder_share_entries",
    );
    expect(rows).toEqual([{ entry_key: second, share_id: replaced.shareId }]);
  });

  it("hides an archived or trashed project until it's restored", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const token = entryTokenOf(link, one.shareId);
    const { workspaceId } = world.owner;
    await setArchived(world.db, workspaceId, "p1", true, Date.now());
    expect((await viewOf(token)).status).toBe(404);
    expect((await listOf(link.token)).body.entries).toEqual([]);
    await setArchived(world.db, workspaceId, "p1", false, Date.now());
    expect((await viewOf(token)).status).toBe(200);
    await trashProject(world.db, workspaceId, "p1", Date.now());
    expect((await viewOf(token)).status).toBe(404);
    await restoreProject(world.db, workspaceId, "p1");
    expect((await viewOf(token)).status).toBe(200);
  });

  it("stops every entry once the folder link is revoked, and keeps project links working", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    expect(await revokeFolderLink(world.db, world.actor, "f1", Date.now())).toBe(true);
    expect((await viewOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    expect((await listOf(link.token)).status).toBe(404);
    expect((await viewOf(one.token)).status).toBe(200);
  });

  it("refuses an entry key from another folder link, and tokens on the wrong routes", async () => {
    const one = await linkProject(world, "p1");
    await addProject(world, "p3", "f2");
    const three = await linkProject(world, "p3");
    const link = await createLink(world);
    const other = await createLink(world, "f2");
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await addEntries(world, [{ projectId: "p3", shareId: three.shareId }], "f2");
    const theirs = entryTokenOf(other, three.shareId).split(".")[1];
    expect((await viewOf(`${link.token}.${theirs}`)).status).toBe(404);
    // Even another link's row for a project in this link's folder (which no Add or move leaves)
    // opens nothing here: an entry belongs to its own link.
    const stray = entryTokenOf(other, one.shareId).split(".")[1];
    await world.db.query(
      `INSERT INTO folder_share_entries (link_id, workspace_id, project_id, share_id, entry_key)
       VALUES ($1, $2, 'p1', $3, $4)`,
      [other.id, world.owner.workspaceId, one.shareId, stray],
    );
    await world.db.query(
      "DELETE FROM folder_share_entries WHERE link_id = $1 AND project_id = 'p1'",
      [link.id],
    );
    expect((await viewOf(`${link.token}.${stray}`)).status).toBe(404);
    expect((await listOf(link.token)).body.entries).toEqual([]);
    expect((await viewOf(entryTokenOf(other, three.shareId))).status).toBe(200);
    // A bare folder token on the project routes, and project tokens on the folder route.
    expect((await viewOf(link.token)).status).toBe(404);
    expect((await get(`/api/s/${link.token}/blobs/page:p1`)).status).toBe(404);
    expect((await listOf(entryTokenOf(link, one.shareId))).status).toBe(404);
    expect((await listOf(one.token)).status).toBe(404);
    expect(await clientAccess(world.services.store, link.token, Date.now())).toBeNull();
    expect(await folderAccess(world.services.store, one.token)).toBeNull();
  });

  it("says paused while its workspace is suspended", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const token = entryTokenOf(link, one.shareId);
    await world.db.query("UPDATE workspaces SET suspended_at = now()");
    expect(await viewOf(token)).toEqual({ status: 404, body: { error: "paused" } });
    expect(await listOf(link.token)).toEqual({ status: 404, body: { error: "paused" } });
    expect(await isGuestSharePaused(link.token)).toBe(true);
    expect(await isGuestSharePaused(token)).toBe(true);
    expect(await openGuestFolder(link.token, null)).toBeNull();
    await world.db.query("UPDATE workspaces SET suspended_at = NULL");
    expect(await isGuestSharePaused(link.token)).toBe(false);
    expect(await isGuestSharePaused(token)).toBe(false);
    // An unknown entry key on a live link is a plain 404: paused is only for a suspended workspace.
    const unknown = `${link.token}.${"A".repeat(22)}`;
    expect(await viewOf(unknown)).toEqual({ status: 404, body: { error: "not-found" } });
    expect(await isGuestSharePaused(unknown)).toBe(false);
  });

  it("still asks for a project's own password, naming the folder link's client (D8, D9)", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    await world.db.query("UPDATE folder_share_links SET client_name = 'Bravo'");
    await changeSharePassword(world.db, world.actor, "p1", "secret words", Date.now());
    const token = entryTokenOf(link, one.shareId);
    expect(await viewOf(token)).toEqual({ status: 401, body: { error: "password-required" } });
    const locked = await openGuestShare(token, null);
    expect(locked).toMatchObject({ locked: true, projectName: "Project p1", clientName: "Bravo" });
    expect(invitationOf(locked)).toEqual({
      company: "acme",
      project: "Project p1",
      client: "Bravo",
    });
    const share = (await world.services.store.byId(one.shareId)) as ShareRecord;
    const pass = issueGuestPass({ id: share.id, password: share.password! }, Date.now());
    const cookie = `${pass.name}=${pass.value}`;
    expect((await viewOf(token, cookie)).body.clientName).toBe("Bravo");
  });

  it("asks for the folder link's own password first, with the folder's name (B3)", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await world.db.query(
      "UPDATE folder_share_links SET client_name = 'Bravo', password_hash = 'h', password_set_at = now()",
    );
    const token = entryTokenOf(link, one.shareId);
    expect((await viewOf(token)).status).toBe(401);
    expect((await listOf(link.token)).status).toBe(401);
    expect(await openGuestShare(token, null)).toMatchObject({
      locked: true,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    expect(await openGuestFolder(link.token, null)).toMatchObject({
      locked: true,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    // Behind the folder link's lock, a project's own password is checked against the folder
    // link's (folder-password.test.ts has the rest), so it's wrong there and earns no pass.
    await changeSharePassword(world.db, world.actor, "p1", "secret words", Date.now());
    const unlock = await unlockRoute.POST(
      new Request(`http://localhost/api/s/${token}/unlock`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" },
        body: JSON.stringify({ password: "secret words" }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(unlock.status).toBe(401);
    expect(await unlock.json()).toEqual({ error: "wrong-password" });
    expect(unlock.headers.get("set-cookie")).toBeNull();
  });

  it("names the folder link's client everywhere, never a project link's (B3)", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    const token = entryTokenOf(link, one.shareId);
    // No client name on the folder link: "you", never Alpha.
    const open = await openGuestShare(token, null);
    expect(open).toMatchObject({ locked: false, view: { clientName: null } });
    expect(invitationOf(open)?.client).toBeNull();
    expect((await invitationCard(token))?.client).toBeNull();
    expect((await invitationCard(link.token))?.client).toBeNull();
    await world.db.query("UPDATE folder_share_links SET client_name = 'Bravo'");
    expect((await viewOf(token)).body.clientName).toBe("Bravo");
    expect(await invitationCard(token)).toMatchObject({ project: "Project p1", client: "Bravo" });
    expect(await invitationCard(link.token)).toMatchObject({
      project: "Spring launch",
      client: "Bravo",
    });
    const folder = await openGuestFolder(link.token, null);
    expect(folderInvitationOf(folder)).toEqual({
      company: "acme",
      project: "Spring launch",
      client: "Bravo",
      folder: true,
    });
    for (const shown of [
      await viewOf(token),
      await listOf(link.token),
      open,
      folder,
      await invitationCard(token),
      await invitationCard(link.token),
    ]) {
      expect(JSON.stringify(shown)).not.toContain("Alpha");
    }
    // The project's own link keeps its own name.
    expect((await viewOf(one.token)).body.clientName).toBe("Alpha");
  });

  it("shares comments both ways between the folder link and the project link (R1)", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const token = entryTokenOf(link, one.shareId);
    const viaFolder = (await clientAccess(world.services.store, token, Date.now()))?.share;
    const viaLink = (await clientAccess(world.services.store, one.token, Date.now()))?.share;
    if (!viaFolder || !viaLink) throw new Error("no share");
    const comment = (id: string) => ({ id, x: 1, y: 1, body: id, author: "Cleo" });
    await addClientComment(world.services, viaFolder, comment("from-folder"), null, Date.now());
    await addClientComment(world.services, viaLink, comment("from-link"), null, Date.now());
    const ids = (view: ClientView) => view.comments.map((entry) => entry.id).sort();
    expect(ids((await viewOf(one.token)).body)).toEqual(["from-folder", "from-link"]);
    expect(ids((await viewOf(token)).body)).toEqual(["from-folder", "from-link"]);
  });

  it("queues the client activity email for the child project when a guest comments through it", async () => {
    holder.notify = true;
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const form = new FormData();
    form.set("comment", JSON.stringify({ id: "c-folder", x: 1, y: 1, body: "Hi", author: "Cleo" }));
    const posted = await guestFetch(`/api/s/${entryTokenOf(link, one.shareId)}/comments`, {
      method: "POST",
      headers: { origin: "http://localhost" },
      body: form,
    });
    expect(posted.status).toBe(201);
    const { rows } = await world.db.query(
      "SELECT project_id, share_id, kind, item_id FROM guest_notifications",
    );
    expect(rows).toEqual([
      { project_id: "p1", share_id: one.shareId, kind: "comment", item_id: "c-folder" },
    ]);
  });

  it("lists names from the review link's copy, and counts without team-only comments", async () => {
    const one = await linkProject(world, "p1", sharedState("Pushed name"));
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await updateProject(
      world.db,
      world.owner.workspaceId,
      "p1",
      { name: "Not pushed" },
      Date.now(),
    );
    const share = (await world.services.store.byId(one.shareId)) as ShareRecord;
    const owner = (id: string, status: "active" | "resolved") => ({
      id,
      x: 1,
      y: 1,
      body: id,
      author: "Ana",
      status,
      createdAt: 1,
      updatedAt: 1,
    });
    await applyChanges(
      world.services,
      share,
      {
        snapshots: [],
        comments: [owner("open", "active"), owner("done", "resolved"), owner("hidden", "active")],
        replies: [],
        deleteSnapshots: [],
        deleteComments: [],
        deleteReplies: [],
        cursor: 0,
      },
      Date.now(),
    );
    // A comment the team made team only, still on the link: never counted.
    await world.db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, origin, team_only)
       VALUES ('p1', 'hidden', 1, 1, 'Hidden', 'Ana', 'team', true)`,
    );
    const [entry] = (await listOf(link.token)).body.entries;
    expect(entry).toMatchObject({
      name: "Pushed name",
      kind: "website",
      locked: false,
      counts: { comments: 2, open: 1 },
      closure: "open",
      signOff: null,
    });
  });

  it("strips a protected project's tile to its name and kind, sign-off included (Qanto 7)", async () => {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    const share = (await world.services.store.byId(one.shareId)) as ShareRecord;
    await world.services.store.putBlob(share.id, {
      key: "snapshot:s1",
      contentType: "image/png",
      size: PNG.length,
      location: { kind: "inline", bytes: PNG },
    });
    await addClientComment(
      world.services,
      share,
      { id: "c1", x: 1, y: 1, body: "Hi", author: "Cleo" },
      null,
      Date.now(),
    );
    await world.services.store.signOff(
      share.id,
      { id: "00000000-0000-4000-8000-0000000000a1", name: "Finisher Name", note: null },
      Date.now(),
    );
    const before = (await listOf(link.token)).body.entries[0];
    expect(before).toMatchObject({ signOff: { name: "Finisher Name" }, closure: "signed-off" });
    await changeSharePassword(world.db, world.actor, "p1", "secret words", Date.now());
    const { body } = await listOf(link.token);
    expect(body.entries).toEqual([
      { key: before?.key, name: "Project p1", kind: "website", locked: true },
    ]);
    expect(JSON.stringify(body)).not.toContain("Finisher");
  });

  it("lists the team's entryProjectIds by the resolver's rule, and no id ever reaches a guest", async () => {
    const one = await linkProject(world, "p1");
    const two = await linkProject(world, "p2");
    await addProject(world, "p3");
    const three = await linkProject(world, "p3");
    await addProject(world, "p4");
    const four = await linkProject(world, "p4");
    const link = await createLink(world);
    await addEntries(world, [
      { projectId: "p1", shareId: one.shareId },
      { projectId: "p2", shareId: two.shareId },
      { projectId: "p3", shareId: three.shareId },
      { projectId: "p4", shareId: four.shareId },
    ]);
    const ids = async () =>
      (await listFolderLinks(world.db, world.owner.workspaceId))[0]?.entryProjectIds;
    expect(await ids()).toEqual(["p1", "p2", "p3", "p4"]);
    // A stale row (its link replaced), an archived project, a moved-out one.
    await world.db.query("DELETE FROM project_share_links WHERE project_id = 'p2'");
    await setArchived(world.db, world.owner.workspaceId, "p3", true, Date.now());
    await world.db.query("UPDATE projects SET folder_id = 'f2' WHERE id = 'p4'");
    expect(await ids()).toEqual(["p1"]);
    expect(keysOf((await listOf(link.token)).body)).toEqual(["Project p1"]);
    const token = entryTokenOf(link, one.shareId);
    const store = world.services.store;
    const access = await clientAccess(store, token, Date.now());
    const shown = [
      (await viewOf(token)).body,
      (await listOf(link.token)).body,
      await openGuestShare(token, null),
      await openGuestFolder(link.token, null),
      await invitationCard(token),
      await invitationCard(link.token),
      access && (await clientView(store, access.share, token, access.folder)),
      await folderClientView(store, (await folderAccess(store, link.token))!, link.token, 0),
    ].map((value) => JSON.stringify(value));
    for (const id of await idsOf(world)) {
      for (const json of shown) expect(json).not.toContain(`"${id}"`);
    }
    for (const json of shown) {
      expect(json).not.toMatch(/entryProjectIds|folderLinks|projectId|shareId|linkId/);
    }
  });

  it("shows the company's logo through a bare folder token, and the list's brand", async () => {
    await createLink(world);
    const link = await createLink(world, "f2");
    expect((await get(`/api/s/${link.token}/brand/logo`)).status).toBe(404);
    await seedLogo(world.db, world.owner.workspaceId, PNG);
    const logo = await get(`/api/s/${link.token}/brand/logo`);
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect((await listOf(link.token)).body.brand).toMatchObject({ custom: true, hasLogo: true });
    await world.db.query("UPDATE workspaces SET suspended_at = now()");
    expect((await get(`/api/s/${link.token}/brand/logo`)).status).toBe(404);
    expect(await invitationCard(link.token)).toBeNull();
  });

  it("never shows another workspace's logo, even when its logo key points at it", async () => {
    const link = await createLink(world);
    const key = await seedLogo(world.db, world.owner.workspaceId, PNG);
    const other = await folderWorld(world.db, "globex");
    const theirs = await createLink(other);
    const pointAt = () =>
      world.db.query("UPDATE workspaces SET logo_blob_key = $2 WHERE id = $1", [
        other.owner.workspaceId,
        key,
      ]);
    await pointAt();
    expect((await get(`/api/s/${link.token}/brand/logo`)).status).toBe(200);
    // The logo row is joined on the link's own workspace...
    expect((await get(`/api/s/${theirs.token}/brand/logo`)).status).toBe(404);
    expect((await listOf(theirs.token)).body.brand).toMatchObject({ hasLogo: false });
    // ...and must sit under that workspace's own logo path, even in a row of its own.
    await seedLogo(world.db, other.owner.workspaceId, PNG);
    await world.db.query("UPDATE workspace_blobs SET key = $2 WHERE workspace_id = $1", [
      other.owner.workspaceId,
      key,
    ]);
    await pointAt();
    expect((await get(`/api/s/${theirs.token}/brand/logo`)).status).toBe(404);
    expect((await listOf(theirs.token)).body.brand).toMatchObject({ hasLogo: false });
  });

  it("audits create, add, remove and revoke, targeting the folder", async () => {
    const one = await linkProject(world, "p1");
    await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    await addEntries(world, [{ projectId: "p2", shareId: one.shareId }]);
    await removeFolderEntry(world.db, world.actor, "f1", "p1", Date.now());
    await revokeFolderLink(world.db, world.actor, "f1", Date.now());
    const { rows } = await world.db.query(
      `SELECT action, target_type, target_id, meta FROM audit_log
       WHERE action LIKE 'folder_share.%' ORDER BY id`,
    );
    expect(rows).toEqual([
      {
        action: "folder_share.created",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["link"] },
      },
      {
        action: "folder_share.projects_added",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["entries"], added: 1 },
      },
      {
        action: "folder_share.project_removed",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["entries"], project: "p1" },
      },
      {
        action: "folder_share.revoked",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["link"] },
      },
    ]);
  });

  it("makes one link per folder, through the API, with no projects on it", async () => {
    const base = `/api/w/${world.owner.workspaceId}/folders/f1/share-link`;
    expect((await call("GET", base, { cookie: world.owner.cookie })).status).toBe(404);
    const created = await call("POST", base, { cookie: world.owner.cookie });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      token: string;
      entries: unknown[];
      pending: unknown[];
    };
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.entries).toEqual([]);
    expect(body.pending).toEqual([
      { projectId: "p1", reason: "unlinked" },
      { projectId: "p2", reason: "unlinked" },
    ]);
    expect((await call("POST", base, { cookie: world.owner.cookie })).status).toBe(409);
    const unknown = `/api/w/${world.owner.workspaceId}/folders/nope/share-link`;
    expect((await call("POST", unknown, { cookie: world.owner.cookie })).status).toBe(404);
    const { rows } = await world.db.query<{ token_hash: string; token_sealed: string }>(
      "SELECT token_hash, token_sealed FROM folder_share_links",
    );
    expect(JSON.stringify(rows)).not.toContain(body.token);
    expect((await call("DELETE", base, { cookie: world.owner.cookie })).status).toBe(204);
    expect((await call("DELETE", base, { cookie: world.owner.cookie })).status).toBe(404);
  });
});
