import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_058 = MIGRATIONS.slice(0, 58);
const NEW = ["059_review_signoffs"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_059 = MIGRATIONS.slice(0, 58 + NEW.length);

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

/** A database at 059 with a project `p1` and its link `linked`, and a member. */
async function at059(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_058)).toHaveLength(58);
  expect(await migrate(db, UP_TO_059)).toEqual(NEW);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  const { rows: users } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ('ana@acme.test', 'x', 'company') RETURNING id",
  );
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO squint_shares
       (id, token_hash, owner_key_hash, project, created_at, updated_at, expires_at,
        workspace_id, project_id)
     VALUES ('linked', 't1', 'o1', '{}', 1000, 1000, NULL, $1, 'p1')`,
    [workspaceId],
  );
  return { db, workspaceId, userId: users[0]?.id ?? "" };
}

let next = 0;
/** A sign-off's id: a uuid, new each time. */
const newId = () => `00000000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`;

async function signOff(
  db: Database,
  workspaceId: string,
  fields: { id?: string; share?: string | null; name?: string; note?: string | null } = {},
) {
  const id = fields.id ?? newId();
  await db.query(
    `INSERT INTO review_signoffs
       (id, workspace_id, project_id, share_id, signer_name, note, comment_count, open_count)
     VALUES ($1, $2, 'p1', $3, $4, $5, 3, 1)`,
    [
      id,
      workspaceId,
      fields.share === undefined ? "linked" : fields.share,
      fields.name ?? "Ana",
      fields.note ?? null,
    ],
  );
  return id;
}

async function rows(db: Database) {
  const { rows: found } = await db.query<{ id: string; share_id: string | null }>(
    "SELECT id, share_id FROM review_signoffs ORDER BY id",
  );
  return found;
}

describe.each(databases)("migration 059 (%s)", (_name, make) => {
  it("keeps one open sign-off per link, and any number once reopened", async () => {
    const { db, workspaceId, userId } = await at059(make);
    const first = await signOff(db, workspaceId);
    await expect(signOff(db, workspaceId)).rejects.toThrow();
    await db.query(
      "UPDATE review_signoffs SET reopened_at = now(), reopened_by_user_id = $2 WHERE id = $1",
      [first, userId],
    );
    await signOff(db, workspaceId);
    expect(await rows(db)).toHaveLength(2);
  });

  it("keeps the history when the link is revoked", async () => {
    const { db, workspaceId } = await at059(make);
    const id = await signOff(db, workspaceId);
    await db.query("DELETE FROM squint_shares WHERE id = 'linked'");
    expect(await rows(db)).toEqual([{ id, share_id: null }]);
    // Several rows without a link never meet the open index.
    await signOff(db, workspaceId, { share: null });
    expect(await rows(db)).toHaveLength(2);
  });

  it("goes with its project", async () => {
    const { db, workspaceId } = await at059(make);
    await signOff(db, workspaceId);
    await db.query("DELETE FROM projects WHERE id = 'p1'");
    expect(await rows(db)).toEqual([]);
  });

  it("keeps who reopened it only while their account exists", async () => {
    const { db, workspaceId, userId } = await at059(make);
    const id = await signOff(db, workspaceId);
    await db.query(
      "UPDATE review_signoffs SET reopened_at = now(), reopened_by_user_id = $2 WHERE id = $1",
      [id, userId],
    );
    await db.query("DELETE FROM users WHERE id = $1", [userId]);
    const { rows: found } = await db.query<{ by: string | null; at: unknown }>(
      "SELECT reopened_by_user_id AS by, reopened_at AS at FROM review_signoffs",
    );
    expect(found[0]?.by).toBeNull();
    expect(found[0]?.at).not.toBeNull();
  });

  it("refuses a name that's empty, padded or too long, and an empty or long note", async () => {
    const { db, workspaceId } = await at059(make);
    await expect(signOff(db, workspaceId, { name: "" })).rejects.toThrow();
    await expect(signOff(db, workspaceId, { name: " Ana" })).rejects.toThrow();
    await expect(signOff(db, workspaceId, { name: "a".repeat(81) })).rejects.toThrow();
    await expect(signOff(db, workspaceId, { note: "" })).rejects.toThrow();
    await expect(signOff(db, workspaceId, { note: "n".repeat(1001) })).rejects.toThrow();
    await signOff(db, workspaceId, { name: "a".repeat(80), note: "n".repeat(1000) });
    expect(await rows(db)).toHaveLength(1);
  });

  it("refuses more open comments than comments", async () => {
    const { db, workspaceId } = await at059(make);
    await expect(
      db.query(
        `INSERT INTO review_signoffs
           (id, workspace_id, project_id, share_id, signer_name, comment_count, open_count)
         VALUES ($1, $2, 'p1', 'linked', 'Ana', 1, 2)`,
        [newId(), workspaceId],
      ),
    ).rejects.toThrow();
  });

  it("changes nothing when it runs again", async () => {
    const { db, workspaceId } = await at059(make);
    const id = await signOff(db, workspaceId);
    expect(await migrate(db, UP_TO_059)).toEqual([]);
    for (const migration of NEW)
      await db.query(MIGRATIONS.find((m) => m.id === migration)?.sql ?? "");
    expect(await rows(db)).toEqual([{ id, share_id: "linked" }]);
    const { rows: indexes } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname = current_schema() AND tablename = 'review_signoffs'
         AND indexname IN ('review_signoffs_open_idx', 'review_signoffs_project_idx')`,
    );
    expect(indexes[0]?.count).toBe(2);
  });
});
