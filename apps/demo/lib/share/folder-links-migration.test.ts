import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_064 = MIGRATIONS.slice(0, 64);
const NEW = ["065_folder_share_links"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_065 = MIGRATIONS.slice(0, 64 + NEW.length);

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

interface At065 {
  db: Database;
  workspaceId: string;
}

const KEY = "k".repeat(22);

/**
 * A database at 064 with a workspace, folders f1 and f2, projects p1 and p2 in f1, and a review
 * link for each (s1, s2); then migrated to 065.
 */
async function at065(make: () => Promise<Database>): Promise<At065> {
  const db = await make();
  expect(await migrate(db, UP_TO_064)).toHaveLength(64);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  for (const folder of ["f1", "f2"]) {
    await db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, $2, $2)", [
      workspaceId,
      folder,
    ]);
  }
  for (const project of ["p1", "p2"]) {
    await db.query(
      `INSERT INTO projects (id, workspace_id, folder_id, name, source)
       VALUES ($1, $2, 'f1', $1, '{"kind":"url","url":"https://a.test/"}')`,
      [project, workspaceId],
    );
    const share = `s${project.slice(1)}`;
    await db.query(
      `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
         workspace_id, project_id)
       VALUES ($1, $1 || '-token', $1 || '-owner', '{}'::jsonb, 0, 0, $2, $3)`,
      [share, workspaceId, project],
    );
    await db.query(
      `INSERT INTO project_share_links (workspace_id, project_id, share_id, token_sealed,
         owner_key_sealed)
       VALUES ($1, $2, $3, 'sealed', 'sealed')`,
      [workspaceId, project, share],
    );
  }
  expect(await migrate(db, UP_TO_065)).toEqual(NEW);
  return { db, workspaceId };
}

const addLink = (w: At065, id = "l1", folder = "f1", extra = "") =>
  w.db.query(
    `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, token_sealed${extra ? ", client_name" : ""})
     VALUES ($1, $2, $3, $1 || '-hash', 'sealed'${extra ? ", $4" : ""})`,
    extra ? [id, w.workspaceId, folder, extra] : [id, w.workspaceId, folder],
  );

const addEntry = (w: At065, project: string, share: string, key = KEY, link = "l1") =>
  w.db.query(
    `INSERT INTO folder_share_entries (link_id, workspace_id, project_id, share_id, entry_key)
     VALUES ($1, $2, $3, $4, $5)`,
    [link, w.workspaceId, project, share, key],
  );

const count = async (db: Database, table: string) => {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return rows[0]?.count ?? 0;
};

describe.each(databases)("migration 065 (%s)", (_name, make) => {
  it("takes one link per folder, with a clean client name and a password with its date", async () => {
    const w = await at065(make);
    await addLink(w);
    await expect(addLink(w, "l2"), "a second link for f1").rejects.toThrow();
    await expect(addLink(w, "l3", "nope"), "an unknown folder").rejects.toThrow();
    await expect(addLink(w, "l4", "f2", " Acme "), "an untrimmed client name").rejects.toThrow();
    await expect(
      addLink(w, "l5", "f2", "x".repeat(81)),
      "a client name too long",
    ).rejects.toThrow();
    await addLink(w, "l6", "f2", "Acme Studio");
    await expect(
      w.db.query("UPDATE folder_share_links SET password_hash = 'h' WHERE id = 'l1'"),
      "a password without its date",
    ).rejects.toThrow();
    await w.db.query(
      "UPDATE folder_share_links SET password_hash = 'h', password_set_at = now() WHERE id = 'l1'",
    );
    await expect(
      w.db.query("UPDATE folder_share_links SET invited_count = -1 WHERE id = 'l1'"),
    ).rejects.toThrow();
  });

  it("pins an entry to its own project's share, with a 22-character key unique per link", async () => {
    const w = await at065(make);
    await addLink(w);
    await addEntry(w, "p1", "s1");
    await expect(
      addEntry(w, "p2", "s1", "m".repeat(22)),
      "another project's share",
    ).rejects.toThrow();
    await expect(addEntry(w, "p2", "s2", "short"), "a short key").rejects.toThrow();
    await expect(addEntry(w, "p2", "s2"), "a key taken on this link").rejects.toThrow();
    await expect(addEntry(w, "p1", "s1", "m".repeat(22)), "the project twice").rejects.toThrow();
    await addEntry(w, "p2", "s2", "m".repeat(22));
    expect(await count(w.db, "folder_share_entries")).toBe(2);
  });

  it("drops entries with their share, their project, their link and the folder", async () => {
    const w = await at065(make);
    await addLink(w);
    await addEntry(w, "p1", "s1");
    await addEntry(w, "p2", "s2", "m".repeat(22));
    await w.db.query("DELETE FROM squint_shares WHERE id = 's1'");
    expect(await count(w.db, "folder_share_entries")).toBe(1);
    await w.db.query("DELETE FROM folder_share_links WHERE id = 'l1'");
    expect(await count(w.db, "folder_share_entries")).toBe(0);
    await addLink(w, "l2");
    await addEntry(w, "p2", "s2", KEY, "l2");
    await w.db.query("DELETE FROM projects WHERE id = 'p2'");
    expect(await count(w.db, "folder_share_entries")).toBe(0);
    await w.db.query("DELETE FROM projects");
    await w.db.query("DELETE FROM folders WHERE id = 'f1'");
    expect(await count(w.db, "folder_share_links")).toBe(0);
  });

  it("changes nothing when it runs again", async () => {
    const w = await at065(make);
    await addLink(w);
    await addEntry(w, "p1", "s1");
    expect(await migrate(w.db, UP_TO_065)).toEqual([]);
    await w.db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await count(w.db, "folder_share_links")).toBe(1);
    expect(await count(w.db, "folder_share_entries")).toBe(1);
  });
});
