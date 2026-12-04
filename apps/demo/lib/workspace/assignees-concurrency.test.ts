import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import {
  addFolder,
  memberSeat,
  NOW,
  seat,
  TEST_AUTH_SECRET,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { migrate } from "../share/migrate";
import { addComment, assignComment } from "./comments";
import { lockMembers } from "./members/locks";
import { personKey } from "./members/person-key";
import { removeMember } from "./members/remove-member";
import { createProject } from "./projects";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Whether `work` settles within `ms`. */
async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([work.then(() => true), pause(ms).then(() => false)]);
}

/** Holds a lock taken by `take` in a transaction of its own until the returned release is called. */
async function hold(
  db: Database,
  take: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<unknown>,
): Promise<() => Promise<void>> {
  let release: () => void = () => {};
  const released = new Promise<void>((done) => {
    release = done;
  });
  let locked: () => void = () => {};
  const taken = new Promise<void>((done) => {
    locked = done;
  });
  const holding = db.transaction(async (tx) => {
    await take(tx);
    locked();
    await released;
  });
  await taken;
  return async () => {
    release();
    await holding;
  };
}

/**
 * Assigning against removing the assignee (§6, "Assign" and "Removal"), which PGlite can't run (it
 * has one connection): set TEST_DATABASE_URL to a throwaway local Postgres. Whichever goes first,
 * a comment is never left assigned to someone removed from the workspace.
 */
describe.skipIf(!TEST_DATABASE_URL)("assigning and removing the assignee, on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;

  beforeAll(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    fresh = await freshSchema(TEST_DATABASE_URL as string, 6);
    db = fresh.db;
    await migrate(db);
  });

  afterAll(async () => {
    await fresh.close();
  });

  let workspaces = 0;

  /** A workspace with its owner, member Ben, and the owner's comment on project p1. */
  async function world(): Promise<{ owner: Seat; ben: Seat; projectId: string; id: string }> {
    workspaces += 1;
    const owner = await seat(db, `assignees-${workspaces}`);
    const ben = await memberSeat(db, owner.workspaceId, undefined, "Ben");
    await addFolder(db, owner.workspaceId);
    const projectId = `a${workspaces}-p1`;
    await createProject(db, owner.workspaceId, URL_PROJECT(projectId), NOW);
    const id = `${projectId}-c1`;
    const comment = { id, x: 1, y: 1, body: "Hi", author: "Ana", status: "active" as const };
    await addComment(db, owner.workspaceId, projectId, comment, owner.userId, NOW);
    return { owner, ben, projectId, id };
  }

  async function stored(projectId: string, id: string): Promise<string | null> {
    const { rows } = await db.query<{ assignee_id: string | null }>(
      "SELECT assignee_id FROM comments WHERE project_id = $1 AND id = $2",
      [projectId, id],
    );
    return rows[0]?.assignee_id ?? null;
  }

  it("a removal under way first: the assignment waits, then is refused", async () => {
    const { owner, ben, projectId, id } = await world();
    const ws = owner.workspaceId;
    const release = await hold(db, async (tx) => {
      await lockMembers(tx, ws);
      await tx.query("DELETE FROM memberships WHERE user_id = $1 AND workspace_id = $2", [
        ben.userId,
        ws,
      ]);
    });
    const assigning = assignComment(
      db,
      { workspaceId: ws, projectId, id },
      personKey(ws, ben.userId),
      owner,
    );
    expect(await settlesWithin(assigning, 300), "it waits for the members lock").toBe(false);
    await release();
    expect(await assigning).toEqual({ ok: false, reason: "not-a-member" });
    expect(await stored(projectId, id)).toBeNull();
  });

  it("an assignment under way first: the removal waits, then clears it", async () => {
    const { owner, ben, projectId, id } = await world();
    const ws = owner.workspaceId;
    // The comment's row is held, so the assignment stops after its members lock (shared).
    const releaseRow = await hold(db, (tx) =>
      tx.query("SELECT 1 FROM comments WHERE project_id = $1 AND id = $2 FOR UPDATE", [
        projectId,
        id,
      ]),
    );
    const assigning = assignComment(
      db,
      { workspaceId: ws, projectId, id },
      personKey(ws, ben.userId),
      owner,
    );
    expect(await settlesWithin(assigning, 300)).toBe(false);
    const removing = removeMember(db, { userId: owner.userId, workspaceId: ws }, ben.userId, NOW);
    expect(await settlesWithin(removing, 300), "it waits for the assignment").toBe(false);
    await releaseRow();
    const assigned = await assigning;
    expect(assigned.ok && assigned.value.assignee).toBe(personKey(ws, ben.userId));
    expect(await removing).toEqual({ ok: true });
    expect(await stored(projectId, id)).toBeNull();
  });

  it("both at once, again and again: never an assignment to the removed member", async () => {
    for (let round = 0; round < 5; round += 1) {
      const { owner, ben, projectId, id } = await world();
      const ws = owner.workspaceId;
      const [assigned, removed] = await Promise.all([
        assignComment(db, { workspaceId: ws, projectId, id }, personKey(ws, ben.userId), owner),
        removeMember(db, { userId: owner.userId, workspaceId: ws }, ben.userId, NOW),
      ]);
      expect(removed).toEqual({ ok: true });
      expect(assigned.ok || assigned.reason === "not-a-member").toBe(true);
      expect(await stored(projectId, id)).toBeNull();
    }
  });
});
