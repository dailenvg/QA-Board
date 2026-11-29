import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  fakeSender,
  guestComment,
  notifyTestDeps,
  notifyWorld,
  sends,
} from "@/test/notify-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { migrate } from "../share/migrate";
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
    expect(one.sends + two.sends).toBe(4);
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
