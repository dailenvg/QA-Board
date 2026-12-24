import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_070 = MIGRATIONS.slice(0, 70);
const NEW = ["071_project_site_access"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_071 = MIGRATIONS.slice(0, 70 + NEW.length);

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

interface Seeded {
  db: Database;
  userId: string;
}

/** A database at 070 with a workspace, a member and a website project. */
async function at070(make: () => Promise<Database>): Promise<Seeded> {
  const db = await make();
  expect(await migrate(db, UP_TO_070)).toHaveLength(70);
  const { rows: workspace } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const { rows: user } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ('ana@acme.test', 'x', 'company') RETURNING id",
  );
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspace[0]?.id],
  );
  return { db, userId: user[0]?.id ?? "" };
}

function insertAccess(seeded: Seeded, kind: string, by: string | null = seeded.userId) {
  return seeded.db.query(
    `INSERT INTO project_site_access (project_id, kind, origin, sealed, updated_by)
     VALUES ('p1', $1, 'https://a.test', 'v1.a.b.c', $2)`,
    [kind, by],
  );
}

const rows = async (db: Database) =>
  (
    await db.query<{ kind: string; updated_by: string | null }>(
      "SELECT kind, updated_by FROM project_site_access ORDER BY kind",
    )
  ).rows;

describe.each(databases)("migration 071 (%s)", (_name, make) => {
  it("adds an empty table, leaving everything else as it was", async () => {
    const seeded = await at070(make);
    expect(await migrate(seeded.db, UP_TO_071)).toEqual(NEW);
    expect(await rows(seeded.db)).toEqual([]);
    const { rows: projects } = await seeded.db.query("SELECT id FROM projects");
    expect(projects).toEqual([{ id: "p1" }]);
  });

  it("keeps one row per kind, and only the three kinds", async () => {
    const seeded = await at070(make);
    await migrate(seeded.db, UP_TO_071);
    for (const kind of ["vercel", "basic", "header"]) await insertAccess(seeded, kind);
    expect((await rows(seeded.db)).map((row) => row.kind)).toEqual(["basic", "header", "vercel"]);
    await expect(insertAccess(seeded, "vercel")).rejects.toThrow();
    await expect(insertAccess(seeded, "cookie")).rejects.toThrow();
  });

  it("needs the origin each row was saved for", async () => {
    const seeded = await at070(make);
    await migrate(seeded.db, UP_TO_071);
    await expect(
      seeded.db.query(
        "INSERT INTO project_site_access (project_id, kind, sealed) VALUES ('p1', 'basic', 'x')",
      ),
    ).rejects.toThrow();
  });

  it("needs a project that exists, and goes with it", async () => {
    const seeded = await at070(make);
    await migrate(seeded.db, UP_TO_071);
    await expect(
      seeded.db.query(
        `INSERT INTO project_site_access (project_id, kind, origin, sealed)
         VALUES ('nope', 'basic', 'https://a.test', 'x')`,
      ),
    ).rejects.toThrow();
    await insertAccess(seeded, "basic");
    await seeded.db.query("DELETE FROM projects WHERE id = 'p1'");
    expect(await rows(seeded.db)).toEqual([]);
  });

  it("keeps a row when the member who saved it is deleted, without them", async () => {
    const seeded = await at070(make);
    await migrate(seeded.db, UP_TO_071);
    await insertAccess(seeded, "header");
    await seeded.db.query("DELETE FROM users WHERE email = 'ana@acme.test'");
    expect(await rows(seeded.db)).toEqual([{ kind: "header", updated_by: null }]);
  });

  it("changes nothing when it runs again", async () => {
    const seeded = await at070(make);
    await migrate(seeded.db, UP_TO_071);
    await insertAccess(seeded, "vercel");
    expect(await migrate(seeded.db, UP_TO_071)).toEqual([]);
    for (const id of NEW) await seeded.db.query(MIGRATIONS.find((m) => m.id === id)?.sql ?? "");
    expect(await rows(seeded.db)).toHaveLength(1);
  });
});
