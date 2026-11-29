import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  fakeSender,
  guestComment,
  notifyTestDeps,
  notifyWorld,
  sends,
} from "@/test/notify-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { NOW, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { migrate } from "../share/migrate";
import { addClientComment } from "../share/service";
import { attachShare } from "../workspace/share-links";
import { deliver } from "./deliver";
import { flushProject } from "./flush";
import { runNotify } from "./run-notify";

/**
 * Flushes and cron runs racing each other, which PGlite can't run (it has
 * one connection): set TEST_DATABASE_URL to a throwaway local Postgres. The
 * per-project advisory lock lets one flush claim; the lease lets one
 * delivery through; so overlapping runs send each item once, with no
 * session-level lock.
 */
describe.skipIf(!TEST_DATABASE_URL)("client activity emails racing on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 12);
    db = fresh.db;
    await migrate(db);
  });

  afterAll(async () => {
    await fresh.close();
  });

  /** Resolves once at least `count` statements of this database wait on a lock. */
  async function waitingForLock(count: number) {
    for (;;) {
      const { rows } = await db.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      );
      if ((rows[0]?.waiting ?? 0) >= count) return;
      await new Promise((done) => setTimeout(done, 10));
    }
  }

  it("a guest's comment racing a re-attach of its link: both finish, no deadlock", async () => {
    const w = await notifyWorld(db);
    // Something else holds the project, so the attach queues for it first and the guest after.
    const holder = await fresh.pool.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [
      w.workspaceId,
      w.projectId,
    ]);
    const proof = { shareId: w.shareId, token: w.token, ownerKey: w.ownerKey };
    const attaching = db
      .transaction((tx) =>
        attachShare(tx, w.workspaceId, w.projectId, proof, NOW, TEST_AUTH_SECRET),
      )
      .then(
        () => "attached",
        (error: { code?: string }) => `attach ${error.code ?? "failed"}`,
      );
    await waitingForLock(1);
    const input = { id: "c1", x: 1, y: 1, body: "Hi", author: "Cleo", snapshotId: "snap-1" };
    const posting = addClientComment(w.services, w.share, input, null, NOW + 1000).then(
      (outcome) => (outcome.ok ? "posted" : `post ${outcome.status}`),
      (error: { code?: string }) => `post ${error.code ?? "failed"}`,
    );
    await waitingForLock(2);
    // The attach takes the project, then the share: the guest mustn't hold the share by then.
    await holder.query("COMMIT");
    holder.release();
    expect(await Promise.all([attaching, posting])).toEqual(["attached", "posted"]);
    const { rows } = await db.query("SELECT 1 FROM guest_notifications WHERE share_id = $1", [
      w.shareId,
    ]);
    expect(rows).toHaveLength(1);
  });

  it("the throttle race: concurrent flushers of one project make one send", async () => {
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    await guestComment(w, "c2");
    const made = await Promise.all(
      Array.from({ length: 6 }, () =>
        flushProject(db, w.workspaceId, w.projectId, notifyTestDeps()),
      ),
    );
    expect(made.flat()).toHaveLength(1);
    expect(await sends(db, w.workspaceId)).toHaveLength(1);
  });

  it("two overlapping cron runs send each item once", async () => {
    const worlds = await Promise.all(Array.from({ length: 4 }, () => notifyWorld(db)));
    for (const w of worlds) await guestComment(w, "c1");
    const send = fakeSender();
    const deps = notifyTestDeps(send, 1000);
    const [one, two] = await Promise.all([runNotify(db, deps), runNotify(db, deps)]);
    // Earlier tests' rows in this schema may be flushed too; these 4 worlds' are checked below.
    expect(one.sends + two.sends).toBeGreaterThanOrEqual(4);
    const ours = (await Promise.all(worlds.map((w) => sends(db, w.workspaceId)))).flat();
    expect(ours.map((row) => row.state)).toEqual(["sent", "sent", "sent", "sent"]);
    // Earlier tests' sends in this schema may go too; each of these went exactly once.
    const keys = send.sent.map((sent) => sent.key);
    for (const row of ours) expect(keys.filter((key) => key === row.id)).toHaveLength(1);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("concurrent deliveries of one send lease it once", async () => {
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    const [id = ""] = await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    const send = fakeSender();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => deliver(db, id, notifyTestDeps(send))),
    );
    expect(results.filter((result) => result === "sent")).toHaveLength(1);
    expect(send.sent).toHaveLength(1);
  });

  it("the lease compares with the database's now(): a skewed app clock doesn't lease early", async () => {
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    const [id = ""] = await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    await db.query(
      "UPDATE notify_sends SET next_attempt_at = now() + interval '1 minute' WHERE id = $1",
      [id],
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 60 * 60 * 1000);
      const send = fakeSender();
      expect(await deliver(db, id, notifyTestDeps(send))).toBe("skipped");
      expect(send.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
