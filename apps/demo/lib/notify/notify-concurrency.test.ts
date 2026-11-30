import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  fakeSender,
  guestComment,
  letTimePass,
  memberWith,
  notifyTestDeps,
  notifyWorld,
  sends,
} from "@/test/notify-fixture";
import { PASSWORD } from "@/test/accounts-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { NOW, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { scheduleAccountDeletion } from "../account/account-deletion";
import { hashPassword } from "../auth/password";
import type { Database } from "../db/database";
import { migrate } from "../share/migrate";
import { addClientComment } from "../share/service";
import { attachShare } from "../workspace/share-links";
import type { Queryable } from "../share/migrate";
import { deliver } from "./deliver";
import { claimDigest, runDigest } from "./digest";
import { dropFromUntriedSends } from "./drop-recipient";
import { flushProject } from "./flush";
import { unsubscribe } from "./unsubscribe";
import { unsubscribeToken } from "./unsubscribe-token";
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

  /** A world whose one comment is frozen into one send to the owner and Bo. */
  async function frozenToTwo() {
    const w = await notifyWorld(db);
    const bo = await memberWith(db, w.workspaceId, `bo-${w.workspaceId}@race.test`, "immediate");
    await guestComment(w, "c1");
    const [id = ""] = await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    return { w, bo, id };
  }

  /** A connection of its own, inside a transaction, as a `Queryable`. */
  async function openTransaction() {
    const client = await fresh.pool.connect();
    await client.query("BEGIN");
    const tx: Queryable = {
      query: async <Row>(text: string, params?: unknown[]) => {
        const result = await client.query(text, params);
        return { rows: result.rows as Row[] };
      },
    };
    const finish = async (how: "COMMIT" | "ROLLBACK") => {
      await client.query(how);
      client.release();
    };
    return { tx, finish };
  }

  const rowText = async (id: string) => {
    const { rows } = await db.query<{ row: string }>(
      "SELECT row_to_json(send)::text AS row FROM notify_sends AS send WHERE id = $1",
      [id],
    );
    return rows[0]?.row;
  };

  it("a prune racing a lease that took the row first never edits the leased send", async () => {
    const { w, bo, id } = await frozenToTwo();
    // The lease's transaction (deliver.ts): the row locked, the attempt counted, not yet committed.
    const lease = await openTransaction();
    await lease.tx.query("SELECT 1 FROM notify_sends WHERE id = $1 FOR UPDATE", [id]);
    await lease.tx.query(
      `UPDATE notify_sends SET attempts = attempts + 1, next_attempt_at = now() + interval '2 minutes'
       WHERE id = $1`,
      [id],
    );
    const pruning = db.transaction((tx) =>
      dropFromUntriedSends(tx, { userId: bo, workspaceId: w.workspaceId }),
    );
    await waitingForLock(1);
    await lease.finish("COMMIT");
    const leasedRow = await rowText(id);
    expect(await pruning).toEqual({ edited: 0, cancelled: 0 });
    expect(await rowText(id)).toBe(leasedRow);
    const [send] = await sends(db, w.workspaceId);
    expect(send?.emails.map((email) => email.userId)).toContain(bo);
  });

  it("a lease racing a prune that took the row first sends only the pruned emails", async () => {
    const { w, bo, id } = await frozenToTwo();
    const prune = await openTransaction();
    expect(
      await dropFromUntriedSends(prune.tx, { userId: bo, workspaceId: w.workspaceId }),
    ).toEqual({ edited: 1, cancelled: 0 });
    const send = fakeSender();
    const delivering = deliver(db, id, notifyTestDeps(send));
    await waitingForLock(1);
    await prune.finish("COMMIT");
    expect(await delivering).toBe("sent");
    expect(send.sent).toHaveLength(1);
    expect(send.sent[0]?.emails.map((email) => email.to)).toEqual([
      expect.stringMatching(/^owner-/),
    ]);
    expect((await sends(db, w.workspaceId))[0]).toMatchObject({ state: "sent", email_count: 1 });
  });

  it("an unsubscribe racing a flush that already read its recipients waits, then prunes the new send", async () => {
    const w = await notifyWorld(db);
    const bo = await memberWith(db, w.workspaceId, `bo-${w.workspaceId}@race.test`, "immediate");
    await guestComment(w, "c1");
    // Holds the outbox row, so the flush stops at its claim: after reading recipients and
    // freezing its send, before committing.
    const holder = await openTransaction();
    await holder.tx.query("SELECT 1 FROM guest_notifications WHERE workspace_id = $1 FOR UPDATE", [
      w.workspaceId,
    ]);
    const flushing = flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    await waitingForLock(1);
    const token = unsubscribeToken({ userId: bo, workspaceId: w.workspaceId }, TEST_AUTH_SECRET);
    const unsubscribing = unsubscribe(db, token, TEST_AUTH_SECRET);
    // The unsubscribe waits on the members lock the flush holds shared.
    await waitingForLock(2);
    await holder.finish("COMMIT");
    const [made] = await Promise.all([flushing, unsubscribing]);
    expect(made).toHaveLength(1);
    const untried = (await sends(db, w.workspaceId)).filter(
      (send) => send.attempts === 0 && ["pending", "held"].includes(send.state),
    );
    expect(untried).toHaveLength(1);
    expect(untried[0]?.emails.map((email) => email.userId)).toEqual([w.owner.userId]);
  });

  /** A world with Bo on the daily digest (no claim yet) and one guest comment. */
  async function digestWorld() {
    const w = await notifyWorld(db);
    const bo = await memberWith(db, w.workspaceId, `bo-${w.workspaceId}@race.test`, "daily");
    await guestComment(w, "c1");
    await letTimePass(db);
    return { w, bo: { userId: bo, workspaceId: w.workspaceId } };
  }

  const digestSends = async (workspaceId: string) =>
    (await sends(db, workspaceId)).filter((send) => send.emails[0]?.subject.startsWith("Daily"));

  it("overlapping digest runs and claims send each member one digest", async () => {
    const worlds = await Promise.all(Array.from({ length: 3 }, () => digestWorld()));
    const send = fakeSender();
    const deps = notifyTestDeps(send, 1000);
    const later = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await Promise.all([
      runDigest(db, deps),
      runDigest(db, deps),
      ...worlds.map(({ bo }) => claimDigest(db, bo, new Date(), deps)),
    ]);
    // A claim on its own doesn't deliver: the notify cron does, as it would within 5 minutes.
    await runNotify(db, deps);
    for (const { w, bo } of worlds) {
      const made = await digestSends(w.workspaceId);
      expect(made).toHaveLength(1);
      expect(made[0]?.emails.map((email) => email.userId)).toEqual([bo.userId]);
      expect(send.sent.filter((sent) => sent.key === made[0]?.id)).toHaveLength(1);
    }
    // Six claims at once for one member: the settings row's lock lets one through.
    const { w, bo } = await digestWorld();
    const claims = await Promise.all(
      Array.from({ length: 6 }, () => claimDigest(db, bo, later, notifyTestDeps())),
    );
    expect(claims.filter((claim) => claim.kind === "send")).toHaveLength(1);
    expect(await digestSends(w.workspaceId)).toHaveLength(1);
  });

  it("an unsubscribe racing a digest that already read its recipient waits, then prunes the new send", async () => {
    const { w, bo } = await digestWorld();
    // Holds Bo's settings row, so the digest stops at its claim: after the members lock
    // (shared) and reading Bo as a recipient, before freezing the send.
    const holder = await openTransaction();
    await holder.tx.query(
      "SELECT 1 FROM member_notification_settings WHERE user_id = $1 FOR UPDATE",
      [bo.userId],
    );
    const claiming = claimDigest(db, bo, new Date(), notifyTestDeps());
    await waitingForLock(1);
    const token = unsubscribeToken(bo, TEST_AUTH_SECRET);
    const unsubscribing = unsubscribe(db, token, TEST_AUTH_SECRET);
    // The unsubscribe waits on the members lock the digest holds shared.
    await waitingForLock(2);
    await holder.finish("COMMIT");
    const [claimed] = await Promise.all([claiming, unsubscribing]);
    expect(claimed.kind).toBe("send");
    const [made] = await digestSends(w.workspaceId);
    expect(made).toMatchObject({ state: "cancelled", attempts: 0 });
  });

  it("an outbox row committed after a digest's claim, though stamped before it, goes in the next digest", async () => {
    const { w, bo } = await digestWorld();
    await guestComment(w, "c2", { body: "Committed late" });
    await db.query("DELETE FROM guest_notifications WHERE workspace_id = $1 AND item_id = 'c2'", [
      w.workspaceId,
    ]);
    // A guest's write whose transaction began (and so stamped its row) before the claim, and
    // commits only after the claim has read its span.
    const writer = await openTransaction();
    await writer.tx.query("SELECT now()");
    await writer.tx.query(
      `INSERT INTO guest_notifications (workspace_id, project_id, share_id, kind, item_id)
       VALUES ($1, $2, $3, 'comment', 'c2')`,
      [w.workspaceId, w.projectId, w.shareId],
    );
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    expect(await claimDigest(db, bo, tomorrow, notifyTestDeps())).toMatchObject({ kind: "send" });
    await writer.finish("COMMIT");
    await letTimePass(db);
    expect(await claimDigest(db, bo, tomorrow, notifyTestDeps())).toMatchObject({ kind: "send" });
    const texts = (await digestSends(w.workspaceId)).map((send) => send.emails[0]?.text ?? "");
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Comment c1");
    expect(texts[0]).not.toContain("Committed late");
    expect(texts[1]).toContain("Committed late");
    expect(texts[1]).not.toContain("Comment c1");
  });

  /** Resolves once `count` statements wait on a lock, or once `done` settles without waiting. */
  async function waitingOrDone(count: number, done: Promise<unknown>) {
    let settled = false;
    void done.then(
      () => (settled = true),
      () => (settled = true),
    );
    while (!settled) {
      const { rows } = await db.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      );
      if ((rows[0]?.waiting ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Bo, on the digest, able to delete his account; and how to delete it. */
  async function deletableBo() {
    const { w, bo } = await digestWorld();
    const { rows } = await db.query<{ email: string }>(
      "UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING email",
      [bo.userId, await hashPassword(PASSWORD)],
    );
    const email = rows[0]?.email ?? "";
    const user = { id: bo.userId, email, name: null, role: "company" as const };
    const request = { confirmText: email, currentPassword: PASSWORD, ip: "203.0.113.9" };
    const deleteBo = () => scheduleAccountDeletion(db, user, request, Date.now());
    const untriedToBo = async () =>
      (await sends(db, w.workspaceId)).filter(
        (send) =>
          send.attempts === 0 &&
          ["pending", "held"].includes(send.state) &&
          send.emails.some((frozen) => frozen.userId === bo.userId),
      );
    return { w, bo, deleteBo, untriedToBo };
  }

  it("a digest that read its recipient first makes an account deletion wait, which then prunes its send", async () => {
    const { w, bo, deleteBo, untriedToBo } = await deletableBo();
    // Holds Bo's settings row: the digest stops after the members lock (shared) and reading Bo.
    const holder = await openTransaction();
    await holder.tx.query(
      "SELECT 1 FROM member_notification_settings WHERE user_id = $1 FOR UPDATE",
      [bo.userId],
    );
    const claiming = claimDigest(db, bo, new Date(), notifyTestDeps());
    await waitingForLock(1);
    const deleting = deleteBo();
    await waitingOrDone(2, deleting);
    await holder.finish("COMMIT");
    const [claimed, deleted] = await Promise.all([claiming, deleting]);
    expect(claimed.kind).toBe("send");
    expect(deleted).toMatchObject({ ok: true });
    expect(await untriedToBo()).toEqual([]);
    expect((await digestSends(w.workspaceId))[0]?.state).toBe("cancelled");
  });

  it("an account deletion under way makes a digest wait, which then leaves the account out", async () => {
    const { w, bo, deleteBo, untriedToBo } = await deletableBo();
    // Holds the workspace (FOR SHARE, which a send's insert doesn't wait on): the deletion stops
    // after taking the members lock and Bo's account row.
    const holder = await openTransaction();
    await holder.tx.query("SELECT 1 FROM workspaces WHERE id = $1 FOR SHARE", [w.workspaceId]);
    const deleting = deleteBo();
    await waitingForLock(1);
    const claiming = claimDigest(db, bo, new Date(), notifyTestDeps());
    await waitingOrDone(2, claiming);
    await holder.finish("COMMIT");
    const [claimed, deleted] = await Promise.all([claiming, deleting]);
    expect(deleted).toMatchObject({ ok: true });
    expect(claimed).toEqual({ kind: "skipped" });
    expect(await untriedToBo()).toEqual([]);
    expect(await digestSends(w.workspaceId)).toEqual([]);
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
