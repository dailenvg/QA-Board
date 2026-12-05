import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { poolDatabase, type Database } from "@/lib/db/database";

/**
 * A throwaway local Postgres for the tests that want a real one
 * (`TEST_DATABASE_URL`, 127.0.0.1 or localhost only); undefined when unset,
 * and those tests skip.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim() || undefined;

if (
  TEST_DATABASE_URL &&
  !["127.0.0.1", "localhost", "[::1]"].includes(new URL(TEST_DATABASE_URL).hostname)
) {
  throw new Error("TEST_DATABASE_URL must point at 127.0.0.1 or localhost.");
}

/**
 * An empty schema of its own in the test database, as the search path of
 * every connection (`connections` of them at most), so a test can migrate
 * from nothing without touching anything else there. Each connection is
 * named after it (`application_name`), so `waitForLockWaits` can tell its own
 * from other test files'. `close` drops it.
 */
export async function freshSchema(
  url: string,
  connections = 4,
): Promise<{ pool: Pool; db: Database; schema: string; close(): Promise<void> }> {
  const schema = `test_${randomBytes(6).toString("hex")}`;
  const admin = new Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({
    connectionString: url,
    max: connections,
    options: `-c search_path=${schema}`,
    application_name: schema,
  });
  return {
    pool,
    db: poolDatabase(pool),
    schema,
    async close() {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}

/**
 * Resolves once at least `count` statements on `fresh`'s own connections wait
 * on a lock (row or advisory). Only its own: other test files racing in the
 * same database never count, so their waits can't release it early. With
 * `done`, also resolves once that settles without them waiting (a statement
 * that may or may not have to wait). Throws when neither happens within
 * `timeoutMs`, so a lock that's missing fails the test instead of hanging it.
 */
export async function waitForLockWaits(
  fresh: { db: Database; schema: string },
  count: number,
  { timeoutMs = 10_000, done }: { timeoutMs?: number; done?: Promise<unknown> } = {},
): Promise<void> {
  let settled = false;
  void done?.then(
    () => (settled = true),
    () => (settled = true),
  );
  const deadline = Date.now() + timeoutMs;
  while (!settled) {
    if (Date.now() > deadline) throw new Error(`no ${count} lock waits within ${timeoutMs} ms`);
    const { rows } = await fresh.db.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE wait_event_type = 'Lock' AND datname = current_database() AND application_name = $1`,
      [fresh.schema],
    );
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
