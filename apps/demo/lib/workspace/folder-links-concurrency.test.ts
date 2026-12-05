import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addProject,
  createLink,
  entryTokenOf,
  folderWorld,
  linkProject,
  sharedState,
  type FolderWorld,
} from "@/test/folder-link-fixture";
import { freshSchema, TEST_DATABASE_URL, waitForLockWaits } from "@/test/postgres";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { clientAccess } from "../share/folder-access";
import { migrate } from "../share/migrate";
import { createShare, revokeShare } from "../share/service";
import { lockShare } from "../share/share-lock";
import { addFolderEntries } from "./folder-links";
import { deleteFolder } from "./folders";
import { trashProject, updateProject } from "./projects";
import { attachShare } from "./share-links";

/**
 * An Add to a folder link racing a move, a project link's revoke and the folder's delete
 * (4b-4 §6, Rev 3 Qanto 1), on two connections, which PGlite can't run (it has one): set
 * TEST_DATABASE_URL to a throwaway local Postgres. Whichever goes first, no moved-out project
 * stays on the link, no foreign key error turns the batch into a 500, and nothing deadlocks.
 * Then two tabs linking one project for the folder link at once (PR 6b): one share is attached,
 * the other discarded, and the project is on the link once.
 */

/**
 * A database on one connection of `pool` whose transaction runs its work, then holds its locks
 * (`ready`) until `release()`, then commits: the first of two racing transactions, stopped just
 * before its commit.
 */
async function heldDatabase(pool: Pool) {
  const client = await pool.connect();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const query: Database["query"] = async <Row>(text: string, params?: unknown[]) => {
    const { rows } = await client.query(text, params);
    return { rows: rows as Row[] };
  };
  const db: Database = {
    query,
    async transaction(run) {
      await client.query("BEGIN");
      try {
        const result = await run({ query });
        markReady();
        await gate;
        await client.query("COMMIT");
        return result;
      } catch (error) {
        markReady();
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
  return { db, ready, release };
}

describe.skipIf(!TEST_DATABASE_URL)("folder link Adds racing on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let slugs = 0;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 8);
    await migrate(fresh.db);
  });

  afterAll(async () => {
    await fresh.close();
  });

  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  });

  /** A new workspace with p1 and p2 in f1, each linked, and f1's folder link. */
  async function world() {
    slugs += 1;
    const made = await folderWorld(fresh.db, `race-${slugs}`);
    // Project ids are unique across workspaces: each world's carry its slug.
    const p1 = `p1-${slugs}`;
    const p2 = `p2-${slugs}`;
    await addProject(made, p1);
    await addProject(made, p2);
    const one = await linkProject(made, p1);
    const two = await linkProject(made, p2);
    const link = await createLink(made);
    const batch = [
      { projectId: p1, shareId: one.shareId },
      { projectId: p2, shareId: two.shareId },
    ];
    return { made, p1, p2, one, two, link, batch };
  }

  const add = (
    made: FolderWorld,
    db: Database,
    batch: Array<{ projectId: string; shareId: string }>,
  ) => addFolderEntries(db, made.actor, "f1", batch, Date.now());

  const entriesOf = async (made: FolderWorld) => {
    const { rows } = await fresh.db.query<{ project_id: string }>(
      "SELECT project_id FROM folder_share_entries WHERE workspace_id = $1 ORDER BY project_id",
      [made.owner.workspaceId],
    );
    return rows.map((row) => row.project_id);
  };

  it("an Add first: the move waits, then drops the entry it just made", async () => {
    const { made, p1, one, link, batch } = await world();
    const held = await heldDatabase(fresh.pool);
    const adding = add(made, held.db, batch);
    await held.ready;
    const moving = updateProject(
      fresh.db,
      made.owner.workspaceId,
      p1,
      { folderId: "f2" },
      Date.now(),
    );
    await waitForLockWaits(fresh, 1);
    held.release();
    expect((await adding)?.map((entry) => entry.outcome)).toEqual(["added", "added"]);
    expect((await moving).ok).toBe(true);
    expect(await entriesOf(made)).toEqual([batch[1]?.projectId]);
    expect(
      await clientAccess(made.services.store, entryTokenOf(link, one.shareId), Date.now()),
    ).toBeNull();
  });

  it("a move first: the Add waits, then answers not-in-folder and writes nothing for it", async () => {
    const { made, p1, p2, batch } = await world();
    const held = await heldDatabase(fresh.pool);
    const moving = updateProject(
      held.db,
      made.owner.workspaceId,
      p1,
      { folderId: "f2" },
      Date.now(),
    );
    await held.ready;
    const adding = add(made, fresh.db, batch);
    await waitForLockWaits(fresh, 1);
    held.release();
    expect((await moving).ok).toBe(true);
    expect(await adding).toEqual([
      { projectId: p1, outcome: "not-in-folder" },
      { projectId: p2, outcome: "added" },
    ]);
    expect(await entriesOf(made)).toEqual([p2]);
  });

  it("a revoke first: the Add waits, then answers unlinked, and adds the rest (no 500)", async () => {
    const { made, p1, p2, one, batch } = await world();
    const client = await fresh.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM squint_shares WHERE id = $1", [one.shareId]);
      const adding = add(made, fresh.db, batch);
      await waitForLockWaits(fresh, 1);
      await client.query("COMMIT");
      expect(await adding).toEqual([
        { projectId: p1, outcome: "unlinked" },
        { projectId: p2, outcome: "added" },
      ]);
    } finally {
      client.release();
    }
    expect(await entriesOf(made)).toEqual([p2]);
  });

  it("an Add first: the revoke waits, then its share's entry goes with it", async () => {
    const { made, p2, one, batch } = await world();
    const held = await heldDatabase(fresh.pool);
    const adding = add(made, held.db, batch);
    await held.ready;
    const revoking = revokeShare(made.services, { id: one.shareId });
    await waitForLockWaits(fresh, 1);
    held.release();
    expect((await adding)?.map((entry) => entry.outcome)).toEqual(["added", "added"]);
    await revoking;
    expect(await entriesOf(made)).toEqual([p2]);
  });

  /** p1 and p2 moved out of f1, and a trashed p3 left in it: f1 holds nothing live. */
  async function trashedOnly() {
    const setup = await world();
    const { made } = setup;
    const now = Date.now();
    for (const id of [setup.p1, setup.p2]) {
      await updateProject(fresh.db, made.owner.workspaceId, id, { folderId: "f2" }, now);
    }
    const p3 = `p3-${slugs}`;
    await addProject(made, p3);
    const three = await linkProject(made, p3);
    await trashProject(fresh.db, made.owner.workspaceId, p3, now);
    return { ...setup, p3, three };
  }

  it("a folder delete mid-way never waits on an Add, which never locks its trashed project", async () => {
    const { made, p3, three } = await trashedOnly();
    // `deleteFolder`'s first two steps, holding the folder and the trashed project's row.
    const client = await fresh.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM folders WHERE workspace_id = $1 AND id = 'f1' FOR UPDATE", [
        made.owner.workspaceId,
      ]);
      await client.query(
        `UPDATE projects SET folder_id = NULL
         WHERE workspace_id = $1 AND deleted_at IS NOT NULL AND folder_id = 'f1'`,
        [made.owner.workspaceId],
      );
      const adding = add(made, fresh.db, [{ projectId: p3, shareId: three.shareId }]);
      // The Add must finish without waiting on the trashed row (a wait here, then the folder's
      // delete waiting on the Add's link lock, would be the deadlock).
      await waitForLockWaits(fresh, 1, { done: adding, timeoutMs: 3_000 }).catch(() => {});
      expect(await adding).toEqual([{ projectId: p3, outcome: "not-in-folder" }]);
      const { rows } = await client.query(
        "DELETE FROM folders WHERE workspace_id = $1 AND id = 'f1' RETURNING id",
        [made.owner.workspaceId],
      );
      expect(rows).toHaveLength(1);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const { rows } = await fresh.db.query(
      "SELECT 1 FROM folder_share_links WHERE workspace_id = $1",
      [made.owner.workspaceId],
    );
    expect(rows).toEqual([]);
  });

  it("a folder delete first: the Add waits, then finds no link (404), never a deadlock", async () => {
    const { made, p3, three } = await trashedOnly();
    const held = await heldDatabase(fresh.pool);
    const deleting = deleteFolder(held.db, made.owner.workspaceId, "f1");
    await held.ready;
    const adding = add(made, fresh.db, [{ projectId: p3, shareId: three.shareId }]);
    await waitForLockWaits(fresh, 1);
    held.release();
    expect((await deleting).ok).toBe(true);
    expect(await adding).toBeNull();
  });

  it("an Add first: the folder delete waits, then deletes the link and its entries", async () => {
    const { made, p3, three } = await trashedOnly();
    const held = await heldDatabase(fresh.pool);
    const adding = add(made, held.db, [{ projectId: p3, shareId: three.shareId }]);
    await held.ready;
    const deleting = deleteFolder(fresh.db, made.owner.workspaceId, "f1");
    await waitForLockWaits(fresh, 1);
    held.release();
    expect(await adding).toEqual([{ projectId: p3, outcome: "not-in-folder" }]);
    expect((await deleting).ok).toBe(true);
    const { rows } = await fresh.db.query(
      "SELECT 1 FROM folder_share_links WHERE workspace_id = $1",
      [made.owner.workspaceId],
    );
    expect(rows).toEqual([]);
  });

  it("an Add first, holding a live project: the folder delete answers not-empty, then and after", async () => {
    const { made, p1, p2, batch } = await world();
    const now = Date.now();
    await updateProject(fresh.db, made.owner.workspaceId, p2, { folderId: "f2" }, now);
    const p3 = `p3-${slugs}`;
    await addProject(made, p3);
    const three = await linkProject(made, p3);
    await trashProject(fresh.db, made.owner.workspaceId, p3, now);
    const mixed = [batch[0]!, { projectId: p3, shareId: three.shareId }];
    const held = await heldDatabase(fresh.pool);
    const adding = add(made, held.db, mixed);
    await held.ready;
    const deleting = deleteFolder(fresh.db, made.owner.workspaceId, "f1");
    await waitForLockWaits(fresh, 1, { done: deleting, timeoutMs: 3_000 }).catch(() => {});
    held.release();
    expect(await adding).toEqual([
      { projectId: p1, outcome: "added" },
      { projectId: p3, outcome: "not-in-folder" },
    ]);
    expect(await deleting).toEqual({ ok: false, reason: "not-empty" });
    const second = await deleteFolder(fresh.db, made.owner.workspaceId, "f1");
    expect(second).toEqual({ ok: false, reason: "not-empty" });
    expect(await entriesOf(made)).toEqual([p1]);
  });

  /** p1 in f1 with f1's link, and a share made in each of two tabs, neither attached yet. */
  async function twoTabs() {
    slugs += 1;
    const made = await folderWorld(fresh.db, `race-${slugs}`);
    const p1 = `p1-${slugs}`;
    await addProject(made, p1);
    await createLink(made);
    const make = () => createShare(made.services, sharedState(`Project ${p1}`), Date.now());
    const [winner, loser] = [await make(), await make()];
    const attach = (db: Database, share: typeof winner) =>
      db.transaction((tx) =>
        attachShare(
          tx,
          made.owner.workspaceId,
          p1,
          { shareId: share.shareId, token: share.token, ownerKey: share.ownerKey },
          Date.now(),
        ),
      );
    return { made, p1, winner, loser, attach };
  }

  /**
   * After the race: the losing tab discards its share once (makeShareLink), reads the winning
   * link in, and both tabs add it. One share is left, and the project is on the link once.
   */
  async function bothAdd({ made, p1, winner, loser }: Awaited<ReturnType<typeof twoTabs>>) {
    await revokeShare(made.services, { id: loser.shareId });
    const pair = [{ projectId: p1, shareId: winner.shareId }];
    const outcomes = await Promise.all([add(made, fresh.db, pair), add(made, fresh.db, pair)]);
    expect(outcomes.map((results) => results?.[0]?.outcome)).toEqual(["added", "added"]);
    expect(await entriesOf(made)).toEqual([p1]);
    const { rows } = await fresh.db.query<{ id: string }>(
      "SELECT id FROM squint_shares WHERE id = ANY($1::text[])",
      [[winner.shareId, loser.shareId]],
    );
    expect(rows.map((row) => row.id)).toEqual([winner.shareId]);
    const { rows: entryShares } = await fresh.db.query<{ share_id: string }>(
      "SELECT share_id FROM folder_share_entries WHERE workspace_id = $1",
      [made.owner.workspaceId],
    );
    expect(entryShares).toEqual([{ share_id: winner.shareId }]);
  }

  it("two tabs linking one project, the winner first: the other waits, then answers linked", async () => {
    const tabs = await twoTabs();
    const held = await heldDatabase(fresh.pool);
    const winning = tabs.attach(held.db, tabs.winner);
    await held.ready;
    const losing = tabs.attach(fresh.db, tabs.loser);
    await waitForLockWaits(fresh, 1);
    held.release();
    expect((await winning).ok).toBe(true);
    expect(await losing).toEqual({ ok: false, reason: "linked" });
    await bothAdd(tabs);
  });

  it("two tabs linking one project, the loser first: held on its share, it answers linked", async () => {
    const tabs = await twoTabs();
    // The losing tab's own sync holds its share's lock as its attach starts.
    const sync = await fresh.pool.connect();
    try {
      await sync.query("BEGIN");
      await lockShare(sync, tabs.loser.shareId);
      const losing = tabs.attach(fresh.db, tabs.loser);
      await waitForLockWaits(fresh, 1);
      // Meanwhile the other tab attaches its share, and commits.
      expect((await tabs.attach(fresh.db, tabs.winner)).ok).toBe(true);
      await sync.query("COMMIT");
      expect(await losing).toEqual({ ok: false, reason: "linked" });
    } finally {
      sync.release();
    }
    await bothAdd(tabs);
  });
});
