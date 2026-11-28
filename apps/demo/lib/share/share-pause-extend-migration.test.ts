import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_057 = MIGRATIONS.slice(0, 57);
const NEW = ["058_share_pause_extend"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_058 = MIGRATIONS.slice(0, 57 + NEW.length);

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

/** A database at 057 with a workspace's link (`linked`) and an anonymous share (`anon`). */
async function at057(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_057)).toHaveLength(57);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id;
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO squint_shares
       (id, token_hash, owner_key_hash, project, created_at, updated_at, expires_at,
        workspace_id, project_id)
     VALUES ('linked', 't1', 'o1', '{}', 1000, 1000, NULL, $1, 'p1'),
            ('anon', 't2', 'o2', '{}', 1000, 1000, 9000, NULL, NULL)`,
    [workspaceId],
  );
  return db;
}

/** Bigints come back as strings from Postgres and as numbers from PGlite. */
const ms = (value: unknown) => (value === null ? null : Number(value));

async function controls(db: Database) {
  const { rows } = await db.query<{
    id: string;
    review_ends_at: unknown;
    comments_paused_at: unknown;
  }>("SELECT id, review_ends_at, comments_paused_at FROM squint_shares ORDER BY id");
  return Object.fromEntries(
    rows.map((row) => [
      row.id,
      { endsAt: ms(row.review_ends_at), pausedAt: ms(row.comments_paused_at) },
    ]),
  );
}

describe.each(databases)("migration 058 (%s)", (_name, make) => {
  it("leaves every link taking comments, its window counted from its creation", async () => {
    const db = await at057(make);
    expect(await migrate(db, UP_TO_058)).toEqual(NEW);
    expect(await controls(db)).toEqual({
      anon: { endsAt: null, pausedAt: null },
      linked: { endsAt: null, pausedAt: null },
    });
  });

  it("lets only a workspace's link be extended or paused", async () => {
    const db = await at057(make);
    await migrate(db, UP_TO_058);
    await db.query(
      `UPDATE squint_shares SET review_ends_at = 5000, comments_paused_at = 2000
       WHERE id = 'linked'`,
    );
    expect((await controls(db)).linked).toEqual({ endsAt: 5000, pausedAt: 2000 });
    await expect(
      db.query("UPDATE squint_shares SET review_ends_at = 5000 WHERE id = 'anon'"),
    ).rejects.toThrow();
    await expect(
      db.query("UPDATE squint_shares SET comments_paused_at = 2000 WHERE id = 'anon'"),
    ).rejects.toThrow();
  });

  it("changes nothing when it runs again", async () => {
    const db = await at057(make);
    await migrate(db, UP_TO_058);
    await db.query("UPDATE squint_shares SET review_ends_at = 5000 WHERE id = 'linked'");
    expect(await migrate(db, UP_TO_058)).toEqual([]);
    for (const id of NEW) await db.query(MIGRATIONS.find((m) => m.id === id)?.sql ?? "");
    expect((await controls(db)).linked).toEqual({ endsAt: 5000, pausedAt: null });
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_constraint
       WHERE conrelid = 'squint_shares'::regclass AND conname IN (
         'squint_shares_review_ends_at_workspace', 'squint_shares_comments_paused_at_workspace')`,
    );
    expect(rows[0]?.count).toBe(2);
  });
});
