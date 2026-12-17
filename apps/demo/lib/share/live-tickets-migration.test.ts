import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_069 = MIGRATIONS.slice(0, 69);
const NEW = ["070_live_tickets"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_070 = MIGRATIONS.slice(0, 69 + NEW.length);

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

const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);

interface Seeded {
  db: Database;
  workspaceId: string;
  userId: string;
}

/** A database at 069 with a workspace, its member, a website project and the project's review link. */
async function at069(make: () => Promise<Database>): Promise<Seeded> {
  const db = await make();
  expect(await migrate(db, UP_TO_069)).toHaveLength(69);
  const { rows: workspace } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const { rows: user } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ('ana@acme.test', 'x', 'company') RETURNING id",
  );
  const workspaceId = workspace[0]?.id ?? "";
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
       workspace_id, project_id)
     VALUES ('s1', 'th', 'oh', '{}', 0, 0, $1, 'p1')`,
    [workspaceId],
  );
  return { db, workspaceId, userId: user[0]?.id ?? "" };
}

interface TicketRow {
  hash?: string;
  userId?: string | null;
  shareId?: string | null;
  folderLinkId?: string | null;
  expiresIn?: string;
}

function insertTicket(seeded: Seeded, row: TicketRow) {
  const { hash = HASH, userId = null, shareId = null, folderLinkId = null } = row;
  return seeded.db.query(
    `INSERT INTO live_tickets (label_hash, project_id, workspace_id, user_id, share_id,
       folder_link_id, upstream_origin, app_origin, expires_at)
     VALUES ($1, 'p1', $2, $3, $4, $5, 'https://a.test', 'https://squintreview.app',
       now() + $6::interval)`,
    [hash, seeded.workspaceId, userId, shareId, folderLinkId, row.expiresIn ?? "8 hours"],
  );
}

const count = async (db: Database) =>
  (await db.query<{ count: number }>("SELECT count(*)::int AS count FROM live_tickets")).rows[0]
    ?.count;

describe.each(databases)("migration 070 (%s)", (_name, make) => {
  it("adds an empty table, leaving everything else as it was", async () => {
    const seeded = await at069(make);
    expect(await migrate(seeded.db, UP_TO_070)).toEqual(NEW);
    expect(await count(seeded.db)).toBe(0);
    const { rows } = await seeded.db.query("SELECT id FROM projects");
    expect(rows).toEqual([{ id: "p1" }]);
  });

  it("takes a member's ticket or a guest's, never both or neither", async () => {
    const seeded = await at069(make);
    await migrate(seeded.db, UP_TO_070);
    await insertTicket(seeded, { userId: seeded.userId });
    await insertTicket(seeded, { hash: OTHER_HASH, shareId: "s1" });
    expect(await count(seeded.db)).toBe(2);
    const both = { hash: "c".repeat(64), userId: seeded.userId, shareId: "s1" };
    await expect(insertTicket(seeded, both)).rejects.toThrow();
    await expect(insertTicket(seeded, { hash: "d".repeat(64) })).rejects.toThrow();
  });

  it("names a folder link only on a guest's ticket", async () => {
    const seeded = await at069(make);
    await migrate(seeded.db, UP_TO_070);
    await seeded.db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, 'f1', 'F')", [
      seeded.workspaceId,
    ]);
    await seeded.db.query(
      `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, token_sealed)
       VALUES ('fl1', $1, 'f1', 'fth', 'sealed')`,
      [seeded.workspaceId],
    );
    await insertTicket(seeded, { shareId: "s1", folderLinkId: "fl1" });
    const member = { hash: OTHER_HASH, userId: seeded.userId, folderLinkId: "fl1" };
    await expect(insertTicket(seeded, member)).rejects.toThrow();
    await seeded.db.query("DELETE FROM folder_share_links WHERE id = 'fl1'");
    expect(await count(seeded.db)).toBe(0);
  });

  it("keeps only a SHA-256 in hex, and a ticket that ends after it starts", async () => {
    const seeded = await at069(make);
    await migrate(seeded.db, UP_TO_070);
    const label = "tabcdefghijklmnopqrstuvwxyz";
    await expect(insertTicket(seeded, { hash: label, userId: seeded.userId })).rejects.toThrow();
    const ended = { userId: seeded.userId, expiresIn: "-1 second" };
    await expect(insertTicket(seeded, ended)).rejects.toThrow();
  });

  it("goes with its project, its workspace, its member's account and its review link", async () => {
    const seeded = await at069(make);
    await migrate(seeded.db, UP_TO_070);
    const deletions: Array<[string, number]> = [
      ["DELETE FROM projects WHERE id = 'p1'", 0],
      ["DELETE FROM squint_shares WHERE id = 's1'", 1],
      ["DELETE FROM users WHERE email = 'ana@acme.test'", 1],
    ];
    for (const [deletion, left] of deletions) {
      const fresh = await at069(make);
      await migrate(fresh.db, UP_TO_070);
      await insertTicket(fresh, { userId: fresh.userId });
      await insertTicket(fresh, { hash: OTHER_HASH, shareId: "s1" });
      await fresh.db.query(deletion);
      expect(await count(fresh.db), deletion).toBe(left);
    }
    await insertTicket(seeded, { userId: seeded.userId });
    await seeded.db.query("DELETE FROM workspaces");
    expect(await count(seeded.db)).toBe(0);
  });

  it("changes nothing when it runs again", async () => {
    const seeded = await at069(make);
    await migrate(seeded.db, UP_TO_070);
    await insertTicket(seeded, { userId: seeded.userId });
    expect(await migrate(seeded.db, UP_TO_070)).toEqual([]);
    for (const id of NEW) await seeded.db.query(MIGRATIONS.find((m) => m.id === id)?.sql ?? "");
    expect(await count(seeded.db)).toBe(1);
  });
});
