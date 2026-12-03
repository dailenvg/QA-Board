import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_061 = MIGRATIONS.slice(0, 61);
const NEW = ["062_comment_mentions"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_062 = MIGRATIONS.slice(0, 61 + NEW.length);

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

/**
 * A database at 062 with a workspace, members Ana and Ben, project p1 with comments c1 and c2,
 * c1's reply r1, and project p2 with comment c1 of its own.
 */
async function at062(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_061)).toHaveLength(61);
  expect(await migrate(db, UP_TO_062)).toEqual(NEW);
  const ana = await user(db, "ana@acme.test");
  const ben = await user(db, "ben@acme.test");
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  for (const project of ["p1", "p2"]) {
    await db.query(
      `INSERT INTO projects (id, workspace_id, name, source)
       VALUES ($1, $2, 'P', '{"kind":"url","url":"https://a.test/"}')`,
      [project, workspaceId],
    );
  }
  for (const [project, id] of [
    ["p1", "c1"],
    ["p1", "c2"],
    ["p2", "c1"],
  ]) {
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, author_user_id, origin)
       VALUES ($1, $2, 1, 1, 'Hi @Ben', 'Ana', $3, 'team')`,
      [project, id, ana],
    );
  }
  await db.query(
    `INSERT INTO comment_replies (project_id, comment_id, id, body, author_name, author_user_id, origin)
     VALUES ('p1', 'c1', 'r1', 'Over to @Ben', 'Ana', $1, 'team')`,
    [ana],
  );
  return { db, ana, ben, workspaceId };
}

function mention(
  db: Database,
  userId: string,
  { project = "p1", comment = "c1", reply = null as string | null } = {},
) {
  return db.query(
    `INSERT INTO comment_mentions (project_id, comment_id, reply_id, user_id) VALUES ($1, $2, $3, $4)`,
    [project, comment, reply, userId],
  );
}

async function count(db: Database): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM comment_mentions",
  );
  return rows[0]?.count ?? 0;
}

describe.each(databases)("migration 062 (%s)", (_name, make) => {
  it("keeps one row per member per comment or reply, on comments and replies that exist", async () => {
    const { db, ana, ben } = await at062(make);
    await mention(db, ben);
    await mention(db, ben, { reply: "r1" });
    await mention(db, ana, { reply: "r1" });
    await mention(db, ben, { comment: "c2" });
    await mention(db, ben, { project: "p2" });
    await expect(mention(db, ben), "the same member twice on a comment").rejects.toThrow();
    await expect(mention(db, ben, { reply: "r1" }), "twice on a reply").rejects.toThrow();
    await expect(mention(db, ben, { comment: "nope" }), "unknown comment").rejects.toThrow();
    await expect(mention(db, ben, { reply: "nope" }), "unknown reply").rejects.toThrow();
    await expect(
      mention(db, ben, { project: "p2", reply: "r1" }),
      "another project's reply",
    ).rejects.toThrow();
    await expect(
      mention(db, "00000000-0000-0000-0000-000000000000"),
      "an unknown account",
    ).rejects.toThrow();
    expect(await count(db)).toBe(5);
  });

  it("deletes rows with their reply, comment, project or workspace, or the account deleted for good", async () => {
    const { db, ana, ben, workspaceId } = await at062(make);
    await mention(db, ben);
    await mention(db, ben, { reply: "r1" });
    await mention(db, ben, { comment: "c2" });
    await mention(db, ana, { comment: "c2" });
    await mention(db, ben, { project: "p2" });
    await db.query("DELETE FROM comment_replies WHERE project_id = 'p1' AND id = 'r1'");
    expect(await count(db), "the reply's row").toBe(4);
    await db.query("DELETE FROM comments WHERE project_id = 'p1' AND id = 'c1'");
    expect(await count(db), "the comment's own row").toBe(3);
    await db.query("DELETE FROM users WHERE id = $1", [ana]);
    expect(await count(db), "the deleted account's row").toBe(2);
    await db.query("DELETE FROM projects WHERE id = 'p1'");
    expect(await count(db), "the project's rows").toBe(1);
    await db.query("DELETE FROM workspaces WHERE id = $1", [workspaceId]);
    expect(await count(db), "the purged workspace's rows").toBe(0);
  });

  it("keeps a removed member's rows: reads leave them out", async () => {
    const { db, ben, workspaceId } = await at062(make);
    await db.query(
      "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
      [ben, workspaceId],
    );
    await mention(db, ben);
    await db.query("DELETE FROM memberships WHERE user_id = $1", [ben]);
    expect(await count(db)).toBe(1);
  });

  it("changes nothing when it runs again", async () => {
    const { db, ben } = await at062(make);
    await mention(db, ben);
    expect(await migrate(db, UP_TO_062)).toEqual([]);
    await db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await count(db)).toBe(1);
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname = current_schema()
         AND indexname IN ('comment_mentions_item_idx', 'comment_mentions_user_idx')`,
    );
    expect(rows[0]?.count).toBe(2);
  });
});
