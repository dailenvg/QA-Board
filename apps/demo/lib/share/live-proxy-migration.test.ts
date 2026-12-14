import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_068 = MIGRATIONS.slice(0, 68);
const NEW = ["069_live_proxy"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_069 = MIGRATIONS.slice(0, 68 + NEW.length);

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

const LIVE = {
  route: "/pricing",
  anchor: { selector: "#plans", xPct: 10, yPct: 20, viewportXPct: 30, viewportYPct: 40 },
  viewport: { width: 1440, height: 900 },
  breakpoint: "desktop",
};

/** A database at 068 with a workspace, a website project, a snapshot, and comments on each surface. */
async function at068(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_068)).toHaveLength(68);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [rows[0]?.id],
  );
  await db.query(
    `INSERT INTO snapshots (project_id, id, blob_key, width, height, source_url)
     VALUES ('p1', 's1', 'k', 1440, 900, 'https://a.test/')`,
  );
  await db.query(
    `INSERT INTO comments (project_id, id, x, y, body, author_name, snapshot_id)
     VALUES ('p1', 'on-snapshot', 1, 1, 'Hi', 'Ana', 's1'),
            ('p1', 'on-frame', 1, 1, 'Hi', 'Ana', NULL)`,
  );
  return db;
}

const setLive = (db: Database, id: string, live: unknown) =>
  db.query("UPDATE comments SET live = $2::jsonb WHERE id = $1", [
    id,
    live === null ? null : JSON.stringify(live),
  ]);

describe.each(databases)("migration 069 (%s)", (_name, make) => {
  it("turns live websites off for every workspace and leaves every comment as it was", async () => {
    const db = await at068(make);
    expect(await migrate(db, UP_TO_069)).toEqual(NEW);
    const { rows: workspaces } = await db.query<{ live_proxy_enabled: boolean }>(
      "SELECT live_proxy_enabled FROM workspaces",
    );
    expect(workspaces).toEqual([{ live_proxy_enabled: false }]);
    const { rows: comments } = await db.query<{ id: string; live: unknown }>(
      "SELECT id, live FROM comments ORDER BY id",
    );
    expect(comments).toEqual([
      { id: "on-frame", live: null },
      { id: "on-snapshot", live: null },
    ]);
  });

  it("takes live on a comment with no snapshot or page, at one of the three breakpoints", async () => {
    const db = await at068(make);
    await migrate(db, UP_TO_069);
    for (const breakpoint of ["desktop", "tablet", "mobile"]) {
      await setLive(db, "on-frame", { ...LIVE, breakpoint });
    }
    const { rows } = await db.query<{ live: unknown }>(
      "SELECT live FROM comments WHERE id = 'on-frame'",
    );
    expect(rows[0]?.live).toEqual({ ...LIVE, breakpoint: "mobile" });
    await setLive(db, "on-frame", null);
  });

  it("refuses live beside a snapshot, without a breakpoint, or as anything but an object", async () => {
    const db = await at068(make);
    await migrate(db, UP_TO_069);
    await expect(setLive(db, "on-snapshot", LIVE)).rejects.toThrow();
    const { breakpoint: _breakpoint, ...withoutBreakpoint } = LIVE;
    for (const live of [withoutBreakpoint, { ...LIVE, breakpoint: "watch" }, [LIVE], "desktop"]) {
      await expect(setLive(db, "on-frame", live)).rejects.toThrow();
    }
  });

  it("changes nothing when it runs again", async () => {
    const db = await at068(make);
    await migrate(db, UP_TO_069);
    await db.query("UPDATE workspaces SET live_proxy_enabled = true");
    await setLive(db, "on-frame", LIVE);
    expect(await migrate(db, UP_TO_069)).toEqual([]);
    for (const id of NEW) await db.query(MIGRATIONS.find((m) => m.id === id)?.sql ?? "");
    const { rows } = await db.query<{ live_proxy_enabled: boolean }>(
      "SELECT live_proxy_enabled FROM workspaces",
    );
    expect(rows).toEqual([{ live_proxy_enabled: true }]);
    const { rows: constraints } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_constraint
       WHERE conname = 'comments_live_surface' AND conrelid = 'comments'::regclass`,
    );
    expect(constraints[0]?.count).toBe(1);
    await expect(
      db.query("UPDATE comments SET snapshot_id = 's1' WHERE id = 'on-frame'"),
    ).rejects.toThrow();
  });
});
