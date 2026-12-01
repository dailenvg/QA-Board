import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STATE } from "@/test/share-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { addFolder, NOW, PAGES_PROJECT, seat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { migrate } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import type { ShareServices } from "../share/server";
import { applyChanges, createShare, editClientComment, ownerShare } from "../share/service";
import { hashSecret } from "../share/tokens";
import type { ShareChange, SharedComment, ShareRecord } from "../share/types";
import type { Rect } from "../store/types";
import { addComment, moveComment } from "./comments";
import { createProject } from "./projects";
import { attachShare, findGuestComment } from "./share-links";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Moves racing each other, and a moved client pin racing its guest's edit on the link (D44,
 * D45, R11), which PGlite can't run (it has one connection): set TEST_DATABASE_URL to a
 * throwaway local Postgres. Each run migrates a schema of its own and drops it.
 */
describe.skipIf(!TEST_DATABASE_URL)("moving pins on Postgres, in parallel", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;
  let services: ShareServices;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 8);
    db = fresh.db;
    await migrate(db);
    services = { store: createPostgresStore(db), blobs: inlineBackend };
  });

  afterAll(async () => {
    await fresh.close();
  });

  /**
   * Holds `sql`'s row lock on a connection of its own. `queued(count)` resolves once `count`
   * statements wait behind it (on it, or on one that does), so other test files' locks never
   * count; `release` lets them go.
   */
  async function hold(sql: string, values: unknown[]) {
    const barrier: PoolClient = await fresh.pool.connect();
    await barrier.query("BEGIN");
    await barrier.query(sql, values);
    const { rows } = await barrier.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const pid = rows[0]?.pid;
    return {
      async queued(count: number) {
        for (;;) {
          const { rows: found } = await db.query<{ waiting: number }>(
            `SELECT count(*)::int AS waiting FROM pg_stat_activity AS a
             WHERE $1 = ANY(pg_blocking_pids(a.pid))
               OR EXISTS (SELECT 1 FROM unnest(pg_blocking_pids(a.pid)) AS b(pid)
                          WHERE $1 = ANY(pg_blocking_pids(b.pid)))`,
            [pid],
          );
          if ((found[0]?.waiting ?? 0) >= count) return;
          await pause(10);
        }
      },
      async release() {
        await barrier.query("COMMIT");
        barrier.release();
      },
    };
  }

  /** Project p1 of a new workspace, shared, with the owner's comment and a guest's pulled in. */
  async function sharedProject(slug: string) {
    const owner = await seat(db, slug);
    await addFolder(db, owner.workspaceId);
    const projectId = `${slug}-p1`;
    await createProject(db, owner.workspaceId, PAGES_PROJECT(projectId), NOW);
    const created = await createShare(services, { ...STATE, comments: [] }, NOW);
    const { shareId, token, ownerKey } = created;
    await db.transaction((tx) =>
      attachShare(
        tx,
        owner.workspaceId,
        projectId,
        { shareId, token, ownerKey },
        NOW,
        TEST_AUTH_SECRET,
      ),
    );
    const share = (await ownerShare(services.store, shareId, ownerKey, NOW)) as ShareRecord;
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    const posted = { id: "guest-1", x: 30, y: 40, body: "First words", author: "Cleo" };
    // Posted with its crop, as a guest's browser does, and the key that browser keeps.
    const key = "k".repeat(43);
    const onLink = { ...posted, status: "active" as const, createdAt: NOW, updatedAt: NOW };
    const linkRow = { ...onLink, pageId: "page-1", crop: { rect } };
    await services.store.insertComment(shareId, linkRow, "client", undefined, hashSecret(key));
    const guest = await findGuestComment(db, owner.workspaceId, projectId, "guest-1");
    const sent = { ...posted, status: "active" as const, pageId: "page-1" };
    await addComment(db, owner.workspaceId, projectId, sent, null, NOW, guest);
    const own = {
      id: "c1",
      x: 10,
      y: 20,
      body: "Ours",
      author: "Dailen",
      status: "active" as const,
    };
    await addComment(
      db,
      owner.workspaceId,
      projectId,
      { ...own, pageId: "page-1" },
      owner.userId,
      NOW,
    );
    const target = (id: string) => ({ workspaceId: owner.workspaceId, projectId, id });
    const actor = { userId: owner.userId, canModerate: true };
    return { owner, projectId, share, key, rect, target, actor };
  }

  it("audits each of two racing moves with the place it really moved from", async () => {
    const { target, actor } = await sharedProject("race-moves");
    const barrier = await hold("SELECT 1 FROM comments WHERE id = 'c1' FOR UPDATE", []);
    const first = moveComment(db, target("c1"), { position: { x: 50, y: 50 } }, NOW, actor);
    await barrier.queued(1);
    const second = moveComment(db, target("c1"), { position: { x: 70, y: 70 } }, NOW, actor);
    await barrier.queued(2);
    await barrier.release();
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    const { rows: audits } = await db.query<{ meta: { from: unknown; to: unknown } }>(
      "SELECT meta FROM audit_log WHERE action = 'comment.moved' AND target_id = $1 ORDER BY id",
      [target("c1").projectId],
    );
    expect(audits).toHaveLength(2);
    // Whichever went first moved it from where it was posted; the other, from where that left it.
    const [one, two] = audits.map((entry) => entry.meta);
    const chain = [one, two].find((meta) => JSON.stringify(meta?.from) === '{"x":10,"y":20}');
    const next = chain === one ? two : one;
    expect(chain).toBeDefined();
    expect(next?.from).toEqual(chain?.to);
    const { rows } = await db.query("SELECT x, y FROM comments WHERE id = 'c1'");
    expect(rows).toEqual([next?.to]);
  });

  /** The owner's push of the guest's comment, moved, as the owner's browser builds it. */
  function movedPush(rect: Rect): ShareChange {
    const comment: SharedComment = {
      id: "guest-1",
      x: 70,
      y: 80,
      body: "First words",
      author: "Cleo",
      status: "active",
      createdAt: NOW,
      updatedAt: NOW + 1_000,
      pageId: "page-1",
      crop: { rect, pin: { x: 240, y: 1200 } },
    };
    return {
      snapshots: [],
      comments: [comment],
      replies: [],
      deleteSnapshots: [],
      deleteComments: [],
      deleteReplies: [],
      cursor: 0,
    };
  }

  it("keeps both a moved client pin and the guest's concurrent edit, in either order", async () => {
    for (const pushFirst of [true, false]) {
      const slug = pushFirst ? "merge-push-first" : "merge-edit-first";
      const { share, key, rect } = await sharedProject(slug);
      const barrier = await hold(
        "SELECT 1 FROM squint_share_comments WHERE share_id = $1 AND id = 'guest-1' FOR UPDATE",
        [share.id],
      );
      const push = () => applyChanges(services, share, movedPush(rect), NOW);
      const edit = () => editClientComment(services, share, "guest-1", key, "New words", NOW + 500);
      const one = pushFirst ? push() : edit();
      await barrier.queued(1);
      const two = pushFirst ? edit() : push();
      await barrier.queued(2);
      await barrier.release();
      const [a, b] = await Promise.all([one, two]);
      expect(a.ok && b.ok).toBe(true);
      const rows = await services.store.comments(share.id);
      expect(rows.find((row) => row.item.id === "guest-1")?.item).toMatchObject({
        body: "New words",
        editedAt: NOW + 500,
        x: 70,
        y: 80,
        crop: { rect, pin: { x: 240, y: 1200 } },
      });
    }
  });
});
