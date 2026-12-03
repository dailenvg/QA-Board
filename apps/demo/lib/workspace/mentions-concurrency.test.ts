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
import { addComment, addMentioningComment, changeComment } from "./comments";
import { lockMembers } from "./members/locks";
import { personKey } from "./members/person-key";
import { createProject } from "./projects";
import { addMentioningReply, addReply, changeReply } from "./replies";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Whether `work` settles within `ms`. */
async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([work.then(() => true), pause(ms).then(() => false)]);
}

/**
 * Mention writes against the members lock (§6, "Mention write"), which PGlite can't run (it has
 * one connection): set TEST_DATABASE_URL to a throwaway local Postgres. A write that carries a
 * mention set waits for a members change under way (L1 shared against L1); one without never
 * touches the lock.
 */
describe.skipIf(!TEST_DATABASE_URL)("mention writes and the members lock, on Postgres", () => {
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

  /** A workspace with its owner, member Ben, project p1 and the owner's comment c0. */
  async function world(): Promise<{ owner: Seat; ben: Seat; projectId: string }> {
    workspaces += 1;
    const owner = await seat(db, `mentions-${workspaces}`);
    const ben = await memberSeat(db, owner.workspaceId, undefined, "Ben");
    await addFolder(db, owner.workspaceId);
    const projectId = `m${workspaces}-p1`;
    await createProject(db, owner.workspaceId, URL_PROJECT(projectId), NOW);
    const c0 = { id: `${projectId}-c0`, x: 1, y: 1, body: "Hi", author: "Ana", status: "active" };
    await addComment(
      db,
      owner.workspaceId,
      projectId,
      { ...c0, status: "active" },
      owner.userId,
      NOW,
    );
    return { owner, ben, projectId };
  }

  /** Holds the workspace's members lock (L1) until the returned release is called. */
  async function holdMembersLock(workspaceId: string): Promise<() => Promise<void>> {
    let release: () => void = () => {};
    const released = new Promise<void>((done) => {
      release = done;
    });
    let locked: () => void = () => {};
    const taken = new Promise<void>((done) => {
      locked = done;
    });
    const holding = db.transaction(async (tx) => {
      await lockMembers(tx, workspaceId);
      locked();
      await released;
    });
    await taken;
    return async () => {
      release();
      await holding;
    };
  }

  it("a comment or reply without mentions goes ahead while the members lock is held", async () => {
    const { owner, projectId } = await world();
    const release = await holdMembersLock(owner.workspaceId);
    try {
      const comment = { id: `${projectId}-c1`, x: 1, y: 1, body: "Hi", author: "Ana" };
      const posted = addComment(
        db,
        owner.workspaceId,
        projectId,
        { ...comment, status: "active" },
        owner.userId,
        NOW,
      );
      expect(await settlesWithin(posted, 1_000)).toBe(true);
      const edited = changeComment(
        db,
        owner.workspaceId,
        projectId,
        comment.id,
        { body: "Hello" },
        NOW,
        owner,
      );
      expect(await settlesWithin(edited, 1_000)).toBe(true);
      const reply = { id: `${projectId}-r1`, body: "Yes", author: "Ana" };
      const team = { kind: "team" as const, userId: owner.userId };
      const replied = addReply(db, owner.workspaceId, projectId, comment.id, reply, team, NOW);
      expect(await settlesWithin(replied, 1_000)).toBe(true);
      const target = { projectId, commentId: comment.id, id: reply.id };
      const words = changeReply(db, owner.workspaceId, target, { body: "Sure" }, NOW, owner);
      expect(await settlesWithin(words, 1_000)).toBe(true);
    } finally {
      await release();
    }
  });

  it("a write carrying mentions waits for a members change, then sees it", async () => {
    const { owner, ben, projectId } = await world();
    const ws = owner.workspaceId;
    const benKey = personKey(ws, ben.userId);
    const comment = { id: `${projectId}-c2`, x: 1, y: 1, body: "@Ben", author: "Ana" };
    const reply = { id: `${projectId}-r2`, body: "@Ben", author: "Ana" };

    // Ben is removed while the comment's mentions wait: they never name him.
    let release = await holdMembersLock(ws);
    const posted = addMentioningComment(
      db,
      ws,
      projectId,
      { ...comment, status: "active", mentions: [benKey] },
      owner.userId,
      NOW,
    );
    expect(await settlesWithin(posted, 300)).toBe(false);
    await db.query("DELETE FROM memberships WHERE user_id = $1 AND workspace_id = $2", [
      ben.userId,
      ws,
    ]);
    await release();
    const added = await posted;
    expect(added.ok && added.value).not.toHaveProperty("mentions");

    // Back in: an edit and a reply carrying mentions wait as well, then name him.
    await db.query(
      "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
      [ben.userId, ws],
    );
    release = await holdMembersLock(ws);
    const edited = changeComment(
      db,
      ws,
      projectId,
      comment.id,
      { body: "@Ben again", mentions: [benKey] },
      NOW,
      owner,
    );
    const replied = addMentioningReply(
      db,
      ws,
      { projectId, commentId: `${projectId}-c0` },
      { ...reply, mentions: [benKey] },
      owner.userId,
      NOW,
    );
    expect(await settlesWithin(Promise.race([edited, replied]), 300)).toBe(false);
    await release();
    expect((await edited)?.mentions).toEqual([benKey]);
    const answered = await replied;
    expect(answered.ok && answered.value.mentions).toEqual([benKey]);
  });
});
