import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_062 = MIGRATIONS.slice(0, 62);
const NEW = ["063_comment_assignee"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_063 = MIGRATIONS.slice(0, 62 + NEW.length);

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

async function user(db: Database, email: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', 'company') RETURNING id",
    [email],
  );
  return rows[0]?.id ?? "";
}

/** A database at 062 with Ana's comments c1 and c2 on project p1, then migrated to 063. */
async function at063(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_062)).toHaveLength(62);
  const ana = await user(db, "ana@acme.test");
  const ben = await user(db, "ben@acme.test");
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [rows[0]?.id],
  );
  for (const id of ["c1", "c2"]) {
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, author_user_id, origin)
       VALUES ('p1', $1, 1, 1, 'Hi', 'Ana', $2, 'team')`,
      [id, ana],
    );
  }
  expect(await migrate(db, UP_TO_063)).toEqual(NEW);
  return { db, ana, ben };
}

async function assignees(db: Database): Promise<Array<string | null>> {
  const { rows } = await db.query<{ assignee_id: string | null }>(
    "SELECT assignee_id FROM comments ORDER BY id",
  );
  return rows.map((row) => row.assignee_id);
}

const assign = (db: Database, id: string, userId: string | null) =>
  db.query("UPDATE comments SET assignee_id = $2 WHERE project_id = 'p1' AND id = $1", [
    id,
    userId,
  ]);

describe.each(databases)("migration 063 (%s)", (_name, make) => {
  it("leaves every comment unassigned, and takes only an account that exists", async () => {
    const { db, ben } = await at063(make);
    expect(await assignees(db)).toEqual([null, null]);
    await assign(db, "c1", ben);
    expect(await assignees(db)).toEqual([ben, null]);
    await expect(
      assign(db, "c2", "00000000-0000-0000-0000-000000000000"),
      "an unknown account",
    ).rejects.toThrow();
  });

  it("clears an assignment when the account is deleted for good, and keeps the comment", async () => {
    const { db, ana, ben } = await at063(make);
    await assign(db, "c1", ben);
    await assign(db, "c2", ana);
    await db.query("DELETE FROM users WHERE id = $1", [ben]);
    expect(await assignees(db)).toEqual([null, ana]);
  });

  it("changes nothing when it runs again", async () => {
    const { db, ben } = await at063(make);
    await assign(db, "c1", ben);
    expect(await migrate(db, UP_TO_063)).toEqual([]);
    await db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await assignees(db)).toEqual([ben, null]);
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname = current_schema() AND indexname = 'comments_assignee_idx'
         AND indexdef LIKE '%WHERE (assignee_id IS NOT NULL)%'`,
    );
    expect(rows[0]?.count).toBe(1);
  });
});
