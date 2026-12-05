import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeSender, notifyTestDeps, sends } from "@/test/notify-fixture";
import { freshSchema, TEST_DATABASE_URL, waitForLockWaits } from "@/test/postgres";
import { memberOutbox, teamComment, teamWorld } from "@/test/team-notify-fixture";
import type { Database } from "../db/database";
import { migrate } from "../share/migrate";
import { flushMember } from "./flush-member";
import { runNotify } from "./run-notify";

/**
 * Team flushes racing each other, which PGlite can't run (it has one
 * connection): set TEST_DATABASE_URL to a throwaway local Postgres. The
 * member's advisory lock lets one flush claim at a time, and the claim
 * itself (`claimed_at IS NULL`, re-checked once a row lock is granted) lets
 * only one claimer have a row, so the flush after a write and the cron
 * never both send an item.
 */
describe.skipIf(!TEST_DATABASE_URL)("mention and assignment emails racing on Postgres", () => {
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

  /** Resolves once at least `count` statements on this file's connections wait on a lock. */
  const waitingForLock = (count: number) => waitForLockWaits(fresh, count);

  it("two flushes of one member at once: each item is claimed and sent once", async () => {
    const w = await teamWorld(db);
    await teamComment(w, "c1", { mentioning: [w.ben] });
    await teamComment(w, "c2", { mentioning: [w.ben] });
    const made = await Promise.all(
      Array.from({ length: 6 }, () => flushMember(db, w.workspaceId, w.ben, notifyTestDeps())),
    );
    const ids = made.filter((id): id is string => id !== null);
    expect(ids).toHaveLength(1);
    const rows = await sends(db, w.workspaceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.emails[0]?.subject).toBe(`2 mentions in Project ${w.projectId}`);
    expect(await memberOutbox(db, w.workspaceId)).toEqual([
      expect.objectContaining({ claimed: true, send_id: ids[0] }),
      expect.objectContaining({ claimed: true, send_id: ids[0] }),
    ]);
  });

  it("a flush whose claim meets another claimer's: it waits, then finds the rows taken and sends nothing", async () => {
    const w = await teamWorld(db);
    await teamComment(w, "c1", { mentioning: [w.ben] });
    // Another claimer, past the advisory lock, has the rows: claimed, not yet committed.
    const other = await fresh.pool.connect();
    await other.query("BEGIN");
    await other.query(
      "UPDATE member_notifications SET claimed_at = now() WHERE workspace_id = $1 AND user_id = $2",
      [w.workspaceId, w.ben],
    );
    const flushing = flushMember(db, w.workspaceId, w.ben, notifyTestDeps());
    // The flush read the rows as unclaimed (the other's change isn't committed) and now waits
    // on their row locks in its claim.
    await waitingForLock(1);
    await other.query("COMMIT");
    other.release();
    expect(await flushing).toBeNull();
    expect(await sends(db, w.workspaceId)).toEqual([]);
  });

  it("a flush waits for another holding the member's advisory lock, then takes its turn", async () => {
    const w = await teamWorld(db);
    await teamComment(w, "c1", { mentioning: [w.ben] });
    // Another flush of Ben's, mid-transaction: it holds his lock (flush-member.ts's key).
    const other = await fresh.pool.connect();
    await other.query("BEGIN");
    await other.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `squint:notify:member:${w.workspaceId}:${w.ben}`,
    ]);
    let done = false;
    const flushing = flushMember(db, w.workspaceId, w.ben, notifyTestDeps()).finally(() => {
      done = true;
    });
    try {
      await waitingForLock(1);
      expect(done, "it waits for the lock before reading anything").toBe(false);
      expect(await memberOutbox(db, w.workspaceId)).toEqual([
        expect.objectContaining({ claimed: false }),
      ]);
    } finally {
      await other.query("COMMIT");
      other.release();
    }
    expect(await flushing).toEqual(expect.any(String));
    expect(await sends(db, w.workspaceId)).toHaveLength(1);
  });

  it("two overlapping cron runs send each member's email once", async () => {
    const worlds = await Promise.all(Array.from({ length: 3 }, () => teamWorld(db)));
    for (const w of worlds) await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
    const send = fakeSender();
    const deps = notifyTestDeps(send, 1000, 1000);
    await Promise.all([runNotify(db, deps), runNotify(db, deps)]);
    const ours = (await Promise.all(worlds.map((w) => sends(db, w.workspaceId)))).flat();
    expect(ours).toHaveLength(6);
    expect(ours.every((row) => row.state === "sent")).toBe(true);
    const keys = send.sent.map((sent) => sent.key);
    for (const row of ours) expect(keys.filter((key) => key === row.id)).toHaveLength(1);
  });
});
