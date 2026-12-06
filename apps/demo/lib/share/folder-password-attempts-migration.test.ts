import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_065 = MIGRATIONS.slice(0, 65);
const NEW = ["066_folder_share_password_attempts"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_066 = MIGRATIONS.slice(0, 65 + NEW.length);

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const databases: Array<[string, () => Promise<Database>]> = [
  ["PGlite", () => Promise.resolve(adaptPglite(new PGlite()))],
  ...(TEST_DATABASE_URL
    ? [
        [
          "Postgres",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string);
            closers.push(() => fresh.close());
            return fresh.db;
          },
        ] as [string, () => Promise<Database>],
      ]
    : []),
];

/** A database at 065 with a folder link (`l1`) on folder f1, protected; then migrated to 066. */
async function at066(make: () => Promise<Database>): Promise<Database> {
  const db = await make();
  expect(await migrate(db, UP_TO_065)).toHaveLength(65);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  await db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, 'f1', 'F')", [
    workspaceId,
  ]);
  await db.query(
    `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, token_sealed,
       password_hash, password_set_at)
     VALUES ('l1', $1, 'f1', 'l1-hash', 'sealed', '$argon2id$hash', now())`,
    [workspaceId],
  );
  expect(await migrate(db, UP_TO_066)).toEqual(NEW);
  return db;
}

const addAttempt = (db: Database, link = "l1") =>
  db.query("INSERT INTO folder_share_password_attempts (link_id, ip_hash) VALUES ($1, 'ip')", [
    link,
  ]);

const count = async (db: Database) => {
  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM folder_share_password_attempts",
  );
  return rows[0]?.count ?? 0;
};

describe.each(databases)("migration 066 (%s)", (_name, make) => {
  it("keeps a folder link's tries, by link, address and time, and leaves the link as it was", async () => {
    const db = await at066(make);
    await addAttempt(db);
    await expect(addAttempt(db, "nope"), "an unknown folder link").rejects.toThrow();
    const { rows } = await db.query<{ password_hash: string }>(
      "SELECT password_hash FROM folder_share_links WHERE id = 'l1'",
    );
    expect(rows[0]?.password_hash).toBe("$argon2id$hash");
    const { rows: indexes } = await db.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE tablename = 'folder_share_password_attempts' AND schemaname = current_schema()
       ORDER BY indexname`,
    );
    expect(indexes.map((index) => index.indexdef.replace(/^.*USING btree /, ""))).toEqual([
      "(at)",
      "(ip_hash, at)",
      "(link_id, ip_hash, at)",
      "(id)",
    ]);
  });

  it("drops a folder link's tries with it", async () => {
    const db = await at066(make);
    await addAttempt(db);
    await addAttempt(db);
    await db.query("DELETE FROM folder_share_links WHERE id = 'l1'");
    expect(await count(db)).toBe(0);
  });

  it("changes nothing when it runs again", async () => {
    const db = await at066(make);
    await addAttempt(db);
    expect(await migrate(db, UP_TO_066)).toEqual([]);
    await db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await count(db)).toBe(1);
  });
});
