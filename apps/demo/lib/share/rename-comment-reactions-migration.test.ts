import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_067 = MIGRATIONS.slice(0, 67);
const NEW = ["068_rename_comment_reactions"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_068 = MIGRATIONS.slice(0, 67 + NEW.length);
const SQL = MIGRATIONS.find((migration) => migration.id === NEW[0])?.sql ?? "";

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

/** A database at 067 with member Ana, project p1's comment c1 and its reply r1, and link s1 holding both. */
async function at067(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_067)).toHaveLength(67);
  const { rows: users } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ('ana@acme.test', 'x', 'company') RETURNING id",
  );
  const ana = users[0]?.id ?? "";
  const { rows: workspaces } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = workspaces[0]?.id ?? "";
  await db.query(
    `INSERT INTO projects (id, workspace_id, folder_id, name, source)
     VALUES ('p1', $1, NULL, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO comments (project_id, id, x, y, body, author_name, author_user_id, origin)
     VALUES ('p1', 'c1', 1, 1, 'Hi', 'Ana', $1, 'team')`,
    [ana],
  );
  await db.query(
    `INSERT INTO comment_replies (project_id, comment_id, id, body, author_name, author_user_id, origin)
     VALUES ('p1', 'c1', 'r1', 'On it', 'Ana', $1, 'team')`,
    [ana],
  );
  await db.query(
    `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
       workspace_id, project_id)
     VALUES ('s1', 't1', 'o1', '{}', 1, 1, $1, 'p1')`,
    [workspaceId],
  );
  await db.query(
    "INSERT INTO squint_share_comments (share_id, id, data, origin) VALUES ('s1', 'c1', '{}', 'owner')",
  );
  await db.query(
    `INSERT INTO squint_share_replies (share_id, comment_id, id, data, origin)
     VALUES ('s1', 'c1', 'r1', '{}', 'owner')`,
  );
  return { db, ana };
}

/** A member's reaction on c1 (or its reply r1). */
function memberReaction(db: Database, ana: string, reaction: string, reply: string | null = null) {
  return db.query(
    `INSERT INTO comment_reactions
       (project_id, comment_id, reply_id, reaction, origin, actor_key, actor_user_id, actor_name)
     VALUES ('p1', 'c1', $1, $2, 'team', $3, $4, 'Ana')`,
    [reply, reaction, ana, ana],
  );
}

/** A guest's reaction on the link's c1 (or its reply r1), live unless `removed`. */
function guestReaction(
  db: Database,
  reaction: string,
  reply: string | null = null,
  removed = false,
) {
  return db.query(
    `INSERT INTO squint_share_reactions
       (share_id, comment_id, reply_id, reaction, actor_key, actor_name, removed)
     VALUES ('s1', 'c1', $1, $2, 'gA', 'Cleo', $3)`,
    [reply, reaction, removed],
  );
}

async function memberRows(db: Database) {
  const { rows } = await db.query<{ reply_id: string | null; reaction: string }>(
    "SELECT reply_id, reaction FROM comment_reactions ORDER BY reaction, reply_id NULLS FIRST",
  );
  return rows;
}

async function guestRows(db: Database) {
  const { rows } = await db.query<{
    reply_id: string | null;
    reaction: string;
    removed: boolean;
    seq: string;
  }>(
    "SELECT reply_id, reaction, removed, seq FROM squint_share_reactions ORDER BY reaction, reply_id NULLS FIRST",
  );
  return rows.map((row) => ({ ...row, seq: Number(row.seq) }));
}

/** Lets a table take the new ids before 068, as newer code writing ahead of it would. */
async function widenCheck(db: Database, table: string) {
  await db.query(`ALTER TABLE ${table} DROP CONSTRAINT ${table}_reaction_check`);
}

describe.each(databases)("migration 068 (%s)", (_name, make) => {
  it("renames watching to good and later to dislike, keeping the rest and each link row's seq", async () => {
    const { db, ana } = await at067(make);
    await memberReaction(db, ana, "watching");
    await memberReaction(db, ana, "later", "r1");
    await memberReaction(db, ana, "love");
    await guestReaction(db, "watching");
    await guestReaction(db, "later", "r1", true);
    await guestReaction(db, "hmm");
    const seqs = new Map((await guestRows(db)).map((row) => [row.reply_id ?? "", row.seq]));

    expect(await migrate(db, UP_TO_068)).toEqual(NEW);

    expect(await memberRows(db)).toEqual([
      { reply_id: "r1", reaction: "dislike" },
      { reply_id: null, reaction: "good" },
      { reply_id: null, reaction: "love" },
    ]);
    const guests = await guestRows(db);
    expect(guests.map(({ seq: _seq, ...row }) => row)).toEqual([
      { reply_id: "r1", reaction: "dislike", removed: true },
      { reply_id: null, reaction: "good", removed: false },
      { reply_id: null, reaction: "hmm", removed: false },
    ]);
    expect(guests.find((row) => row.reply_id === "r1")?.seq).toBe(seqs.get("r1"));
  });

  it("keeps the new row when an actor already has both, on comments and on replies", async () => {
    const { db, ana } = await at067(make);
    await widenCheck(db, "comment_reactions");
    await widenCheck(db, "squint_share_reactions");
    await memberReaction(db, ana, "watching");
    await memberReaction(db, ana, "good");
    await memberReaction(db, ana, "later", "r1");
    await memberReaction(db, ana, "dislike", "r1");
    await guestReaction(db, "watching");
    await guestReaction(db, "good", null, true);
    const kept = (await guestRows(db)).find((row) => row.reaction === "good")?.seq;

    expect(await migrate(db, UP_TO_068)).toEqual(NEW);

    expect(await memberRows(db)).toEqual([
      { reply_id: "r1", reaction: "dislike" },
      { reply_id: null, reaction: "good" },
    ]);
    expect(await guestRows(db)).toEqual([
      { reply_id: null, reaction: "good", removed: true, seq: kept },
    ]);
  });

  it("refuses the old ids and takes the new ones, by name", async () => {
    const { db, ana } = await at067(make);
    expect(await migrate(db, UP_TO_068)).toEqual(NEW);
    for (const old of ["watching", "later"]) {
      await expect(memberReaction(db, ana, old)).rejects.toThrow(
        /comment_reactions_reaction_check/,
      );
      await expect(guestReaction(db, old)).rejects.toThrow(/squint_share_reactions_reaction_check/);
    }
    for (const id of ["love", "agree", "hmm", "wow", "good", "dislike"]) {
      await memberReaction(db, ana, id);
      await guestReaction(db, id);
    }
    expect(await memberRows(db)).toHaveLength(6);
    expect(await guestRows(db)).toHaveLength(6);
  });

  it("changes nothing when it runs again", async () => {
    const { db, ana } = await at067(make);
    await memberReaction(db, ana, "watching");
    await guestReaction(db, "later");
    expect(await migrate(db, UP_TO_068)).toEqual(NEW);
    const members = await memberRows(db);
    const guests = await guestRows(db);
    const checks = () =>
      db.query<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname IN ('comment_reactions_reaction_check', 'squint_share_reactions_reaction_check')
           AND connamespace = current_schema()::regnamespace
         ORDER BY conname`,
      );
    const before = (await checks()).rows;

    expect(await migrate(db, UP_TO_068)).toEqual([]);
    await db.query(SQL);

    expect(await memberRows(db)).toEqual(members);
    expect(await guestRows(db)).toEqual(guests);
    expect((await checks()).rows).toEqual(before);
    expect(before).toHaveLength(2);
  });
});
