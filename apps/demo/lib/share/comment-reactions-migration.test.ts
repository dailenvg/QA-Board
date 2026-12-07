import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_066 = MIGRATIONS.slice(0, 66);
const NEW = ["067_comment_reactions"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_067 = MIGRATIONS.slice(0, 66 + NEW.length);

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
 * A database at 067 with a workspace, member Ana, project p1 with comments c1 and c2 and c1's
 * reply r1, project p2 with comment c1 of its own, and p1's review link s1 holding c1, r1 and c2.
 */
async function at067(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_066)).toHaveLength(66);
  expect(await migrate(db, UP_TO_067)).toEqual(NEW);
  const ana = await user(db, "ana@acme.test");
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  for (const project of ["p1", "p2"]) {
    await db.query(
      `INSERT INTO projects (id, workspace_id, folder_id, name, source)
       VALUES ($1, $2, NULL, 'P', '{"kind":"url","url":"https://a.test/"}')`,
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
       VALUES ($1, $2, 1, 1, 'Hi', 'Ana', $3, 'team')`,
      [project, id, ana],
    );
  }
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
  for (const id of ["c1", "c2"]) {
    await db.query(
      `INSERT INTO squint_share_comments (share_id, id, data, origin) VALUES ('s1', $1, '{}', 'owner')`,
      [id],
    );
  }
  await db.query(
    `INSERT INTO squint_share_replies (share_id, comment_id, id, data, origin)
     VALUES ('s1', 'c1', 'r1', '{}', 'owner')`,
  );
  return { db, ana, workspaceId };
}

interface MemberReaction {
  project?: string;
  comment?: string;
  reply?: string | null;
  reaction?: string;
  actorKey?: string;
}

/** A member's reaction, as `ON CONFLICT` on the expression index writes it. */
function memberReaction(
  db: Database,
  userId: string,
  {
    project = "p1",
    comment = "c1",
    reply = null,
    reaction = "love",
    actorKey,
  }: MemberReaction = {},
) {
  return db.query<{ inserted: number }>(
    `INSERT INTO comment_reactions
       (project_id, comment_id, reply_id, reaction, origin, actor_key, actor_user_id, actor_name)
     VALUES ($1, $2, $3, $4, 'team', $5, $6, 'Ana')
     ON CONFLICT (project_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key) DO NOTHING
     RETURNING 1 AS inserted`,
    [project, comment, reply, reaction, actorKey ?? userId, userId],
  );
}

interface GuestReaction {
  share?: string;
  comment?: string;
  reply?: string | null;
  reaction?: string;
  actorKey?: string;
  actorName?: string;
  guestNumber?: number | null;
}

/** A guest's reaction on the link, as the guest's writer will upsert it. */
function guestReaction(
  db: Database,
  {
    share = "s1",
    comment = "c1",
    reply = null,
    reaction = "love",
    actorKey = "gAAAAAAAAAAAAAAAAAAAAAA",
    actorName = "Cleo",
    guestNumber = null,
  }: GuestReaction = {},
) {
  return db.query<{ inserted: number }>(
    `INSERT INTO squint_share_reactions
       (share_id, comment_id, reply_id, reaction, actor_key, actor_name, guest_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (share_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key) DO NOTHING
     RETURNING 1 AS inserted`,
    [share, comment, reply, reaction, actorKey, actorName, guestNumber],
  );
}

async function count(db: Database, table: string): Promise<number> {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return rows[0]?.count ?? 0;
}

describe.each(databases)("migration 067 (%s)", (_name, make) => {
  it("keeps one row per actor per reaction per target, on comments and replies that exist", async () => {
    const { db, ana } = await at067(make);
    expect((await memberReaction(db, ana)).rows).toHaveLength(1);
    expect((await memberReaction(db, ana)).rows, "the same reaction again").toHaveLength(0);
    expect((await memberReaction(db, ana, { reaction: "hmm" })).rows).toHaveLength(1);
    expect((await memberReaction(db, ana, { reply: "r1" })).rows).toHaveLength(1);
    expect((await memberReaction(db, ana, { reply: "r1" })).rows, "a reply's twice").toHaveLength(
      0,
    );
    expect((await memberReaction(db, ana, { project: "p2" })).rows).toHaveLength(1);
    await expect(memberReaction(db, ana, { comment: "nope" }), "unknown comment").rejects.toThrow();
    await expect(memberReaction(db, ana, { reply: "nope" }), "unknown reply").rejects.toThrow();
    await expect(
      memberReaction(db, ana, { project: "p2", reply: "r1" }),
      "another project's reply",
    ).rejects.toThrow();
    expect(await count(db, "comment_reactions")).toBe(4);

    expect((await guestReaction(db)).rows).toHaveLength(1);
    expect((await guestReaction(db)).rows, "the same guest again").toHaveLength(0);
    expect((await guestReaction(db, { reply: "r1" })).rows).toHaveLength(1);
    expect((await guestReaction(db, { actorKey: "gB" })).rows).toHaveLength(1);
    await expect(guestReaction(db, { comment: "nope" }), "not on the link").rejects.toThrow();
    await expect(guestReaction(db, { reply: "nope" }), "a reply not on the link").rejects.toThrow();
    expect(await count(db, "squint_share_reactions")).toBe(3);
  });

  it("numbers link rows in the pull's sequence, live and dated when written", async () => {
    const { db } = await at067(make);
    await guestReaction(db);
    await guestReaction(db, { actorKey: "gB" });
    const { rows } = await db.query<{ seq: string; removed: boolean; reacted_at: Date }>(
      "SELECT seq, removed, reacted_at FROM squint_share_reactions ORDER BY seq",
    );
    const [first, second] = rows;
    expect(Number(second?.seq)).toBeGreaterThan(Number(first?.seq));
    const { rows: comments } = await db.query<{ seq: string }>(
      "SELECT max(seq) AS seq FROM squint_share_comments",
    );
    expect(Number(first?.seq)).toBeGreaterThan(Number(comments[0]?.seq));
    expect(rows.every((row) => !row.removed && row.reacted_at instanceof Date)).toBe(true);
  });

  it("ties a member's row to their account and a guest's to its link", async () => {
    const { db, ana } = await at067(make);
    const insert = (origin: string, key: string, userId: string | null, share: string | null) =>
      db.query(
        `INSERT INTO comment_reactions
           (project_id, comment_id, reaction, origin, actor_key, actor_user_id, source_share_id)
         VALUES ('p1', 'c1', 'love', $1, $2, $3, $4)`,
        [origin, key, userId, share],
      );
    const refusals: Array<[string, () => Promise<unknown>]> = [
      ["a member without an account", () => insert("team", ana, null, null)],
      ["a member keyed by anything but their id", () => insert("team", "someone", ana, null)],
      ["a guest with an account", () => insert("client", "gA", ana, "s1")],
      ["a guest without a link", () => insert("client", "gA", null, null)],
    ];
    for (const [why, refused] of refusals) {
      await expect(refused(), why).rejects.toThrow(/comment_reactions_actor_check/);
    }
    await insert("team", ana, ana, null);
    await insert("client", "gA", null, "s1");
    expect(await count(db, "comment_reactions")).toBe(2);
  });

  it("refuses what its checks refuse, by name", async () => {
    const { db, ana } = await at067(make);
    const refusals: Array<[RegExp, () => Promise<unknown>]> = [
      [/comment_reactions_reaction_check/, () => memberReaction(db, ana, { reaction: "laugh" })],
      [
        // Postgres tests checks in name order, so the actor check, which needs an origin, goes first.
        /comment_reactions_(actor|origin)_check/,
        () =>
          db.query(
            `INSERT INTO comment_reactions (project_id, comment_id, reaction, origin, actor_key)
         VALUES ('p1', 'c1', 'love', 'admin', 'x')`,
          ),
      ],
      [
        /comment_reactions_actor_key_check/,
        () =>
          db.query(
            `INSERT INTO comment_reactions
           (project_id, comment_id, reaction, origin, actor_key, source_share_id)
         VALUES ('p1', 'c1', 'love', 'client', $1, 's1')`,
            ["g".repeat(65)],
          ),
      ],
      [
        /comment_reactions_actor_key_check/,
        () =>
          db.query(
            `INSERT INTO comment_reactions
           (project_id, comment_id, reaction, origin, actor_key, source_share_id)
         VALUES ('p1', 'c1', 'love', 'client', '', 's1')`,
          ),
      ],
      [
        /comment_reactions_actor_name_check/,
        () =>
          db.query(
            `INSERT INTO comment_reactions
           (project_id, comment_id, reaction, origin, actor_key, actor_name, source_share_id)
         VALUES ('p1', 'c1', 'love', 'client', 'gA', $1, 's1')`,
            ["n".repeat(81)],
          ),
      ],
      [/squint_share_reactions_reaction_check/, () => guestReaction(db, { reaction: "laugh" })],
      [
        /squint_share_reactions_actor_key_check/,
        () => guestReaction(db, { actorKey: "g".repeat(65) }),
      ],
      [/squint_share_reactions_actor_key_check/, () => guestReaction(db, { actorKey: "" })],
      [/squint_share_reactions_actor_name_check/, () => guestReaction(db, { actorName: "" })],
      [
        /squint_share_reactions_actor_name_check/,
        () => guestReaction(db, { actorName: "n".repeat(81) }),
      ],
      [/squint_share_reactions_guest_number_check/, () => guestReaction(db, { guestNumber: 0 })],
      [
        /squint_share_reaction_mirror_through_check/,
        () =>
          db.query(
            "INSERT INTO squint_share_reaction_mirror (share_id, through) VALUES ('s1', -1)",
          ),
      ],
      [
        /squint_share_reaction_mirror_next_guest_number_check/,
        () =>
          db.query(
            "INSERT INTO squint_share_reaction_mirror (share_id, next_guest_number) VALUES ('s1', 0)",
          ),
      ],
    ];
    for (const [constraint, refused] of refusals) {
      await expect(refused(), String(constraint)).rejects.toThrow(constraint);
    }
    expect((await memberReaction(db, ana, { reaction: "later" })).rows).toHaveLength(1);
    expect((await guestReaction(db, { actorName: "n".repeat(80), guestNumber: 1 })).rows).toEqual([
      { inserted: 1 },
    ]);
  });

  it("starts a link's watermark at 0 and its guest numbers at 1, one row per link", async () => {
    const { db } = await at067(make);
    await db.query("INSERT INTO squint_share_reaction_mirror (share_id) VALUES ('s1')");
    const { rows } = await db.query(
      "SELECT through, next_guest_number FROM squint_share_reaction_mirror",
    );
    expect(rows.map((row) => ({ ...row, through: Number(row.through) }))).toEqual([
      { through: 0, next_guest_number: 1 },
    ]);
    await expect(
      db.query("INSERT INTO squint_share_reaction_mirror (share_id) VALUES ('s1')"),
      "a second row for the link",
    ).rejects.toThrow();
    await expect(
      db.query("INSERT INTO squint_share_reaction_mirror (share_id) VALUES ('nope')"),
      "a link that isn't there",
    ).rejects.toThrow();
  });

  it("deletes workspace rows with their reply, comment, project or workspace, or the account", async () => {
    const { db, ana, workspaceId } = await at067(make);
    await memberReaction(db, ana);
    await memberReaction(db, ana, { reply: "r1" });
    await memberReaction(db, ana, { comment: "c2" });
    await memberReaction(db, ana, { project: "p2" });
    await db.query(
      `INSERT INTO comment_reactions
         (project_id, comment_id, reaction, origin, actor_key, actor_name, source_share_id)
       VALUES ('p1', 'c2', 'hmm', 'client', 'gA', 'Cleo', 's1')`,
    );
    await db.query("DELETE FROM comment_replies WHERE project_id = 'p1' AND id = 'r1'");
    expect(await count(db, "comment_reactions"), "the reply's row").toBe(4);
    await db.query("DELETE FROM comments WHERE project_id = 'p1' AND id = 'c1'");
    expect(await count(db, "comment_reactions"), "the comment's own row").toBe(3);
    await db.query("DELETE FROM squint_shares WHERE id = 's1'");
    expect(await count(db, "comment_reactions"), "a client row outlives its link").toBe(3);
    await db.query("DELETE FROM users WHERE id = $1", [ana]);
    expect(await count(db, "comment_reactions"), "the deleted account's rows").toBe(1);
    await db.query("DELETE FROM projects WHERE id = 'p1'");
    expect(await count(db, "comment_reactions"), "the project's rows").toBe(0);
    await memberReaction(db, await user(db, "ben@acme.test"), { project: "p2" });
    await db.query("DELETE FROM workspaces WHERE id = $1", [workspaceId]);
    expect(await count(db, "comment_reactions"), "the purged workspace's rows").toBe(0);
  });

  it("deletes link rows with the link's reply, comment or the link, and the watermark with it", async () => {
    const { db } = await at067(make);
    await guestReaction(db);
    await guestReaction(db, { reply: "r1" });
    await guestReaction(db, { comment: "c2" });
    await db.query("INSERT INTO squint_share_reaction_mirror (share_id) VALUES ('s1')");
    await db.query("DELETE FROM squint_share_replies WHERE share_id = 's1' AND id = 'r1'");
    expect(await count(db, "squint_share_reactions"), "the reply's row").toBe(2);
    await db.query("DELETE FROM squint_share_comments WHERE share_id = 's1' AND id = 'c1'");
    expect(await count(db, "squint_share_reactions"), "the comment's row").toBe(1);
    await db.query("DELETE FROM squint_shares WHERE id = 's1'");
    expect(await count(db, "squint_share_reactions"), "the link's rows").toBe(0);
    expect(await count(db, "squint_share_reaction_mirror"), "its watermark").toBe(0);
  });

  it("changes nothing when it runs again", async () => {
    const { db, ana } = await at067(make);
    await memberReaction(db, ana);
    await guestReaction(db);
    await db.query("INSERT INTO squint_share_reaction_mirror (share_id, through) VALUES ('s1', 5)");
    expect(await migrate(db, UP_TO_067)).toEqual([]);
    await db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await count(db, "comment_reactions")).toBe(1);
    expect(await count(db, "squint_share_reactions")).toBe(1);
    const { rows: mirror } = await db.query<{ through: string }>(
      "SELECT through FROM squint_share_reaction_mirror",
    );
    expect(Number(mirror[0]?.through)).toBe(5);
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname = current_schema()
         AND indexname IN ('comment_reactions_item_idx', 'comment_reactions_user_idx',
           'squint_share_reactions_item_idx', 'squint_share_reactions_seq_idx',
           'squint_share_reactions_live_idx')`,
    );
    expect(rows[0]?.count).toBe(5);
  });
});
