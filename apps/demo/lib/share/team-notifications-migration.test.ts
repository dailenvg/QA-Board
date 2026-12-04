import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_063 = MIGRATIONS.slice(0, 63);
const NEW = ["064_team_notifications"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_064 = MIGRATIONS.slice(0, 63 + NEW.length);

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

interface At064 {
  db: Database;
  workspaceId: string;
  ana: string;
  ben: string;
}

const send = (db: Database, workspaceId: string, kind: string) =>
  db.query(
    `INSERT INTO notify_sends (id, kind, workspace_id, emails, email_count, state)
     VALUES ($1, $2, $3, '[]'::jsonb, 1, 'pending')`,
    [randomUUID(), kind, workspaceId],
  );

/**
 * A database at 063 with a workspace, its owner Ana and member Ben, Ana's comment c1 on p1, a
 * batch and a digest already sent and Ana's client activity set to Daily; then migrated to 064.
 */
async function at064(make: () => Promise<Database>): Promise<At064> {
  const db = await make();
  expect(await migrate(db, UP_TO_063)).toHaveLength(63);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  const people: string[] = [];
  for (const [email, role] of [
    ["ana@acme.test", "owner"],
    ["ben@acme.test", "member"],
  ] as const) {
    const { rows: users } = await db.query<{ id: string }>(
      "INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', 'company') RETURNING id",
      [email],
    );
    const id = users[0]?.id ?? "";
    await db.query("INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, $3)", [
      id,
      workspaceId,
      role,
    ]);
    people.push(id);
  }
  const [ana = "", ben = ""] = people;
  await db.query(
    `INSERT INTO projects (id, workspace_id, name, source)
     VALUES ('p1', $1, 'P', '{"kind":"url","url":"https://a.test/"}')`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO comments (project_id, id, x, y, body, author_name, author_user_id, origin)
     VALUES ('p1', 'c1', 1, 1, 'Hi', 'Ana', $1, 'team')`,
    [ana],
  );
  await send(db, workspaceId, "batch");
  await send(db, workspaceId, "digest");
  await db.query(
    `INSERT INTO member_notification_settings (user_id, workspace_id, guest_activity)
     VALUES ($1, $2, 'daily')`,
    [ana, workspaceId],
  );
  expect(await migrate(db, UP_TO_064)).toEqual(NEW);
  return { db, workspaceId, ana, ben };
}

const queue = (
  db: Database,
  w: At064,
  userId: string,
  kind: string,
  replyId: string | null = null,
) =>
  db.query(
    `INSERT INTO member_notifications
       (workspace_id, project_id, user_id, kind, comment_id, reply_id, actor_user_id)
     VALUES ($1, 'p1', $2, $3, 'c1', $4, $5)`,
    [w.workspaceId, userId, kind, replyId, w.ana],
  );

/** The kind CHECK's oid, in this schema only: other tests' schemas share the database. */
const KIND_CHECK_OID = `SELECT oid::int AS oid FROM pg_constraint
  WHERE conrelid = 'notify_sends'::regclass AND conname = 'notify_sends_kind_check'`;

/** The definition of `notify_sends`' kind CHECK. */
async function kindCheck(db: Database): Promise<string[]> {
  const { rows } = await db.query<{ def: string }>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid = 'notify_sends'::regclass AND conname = 'notify_sends_kind_check'`,
  );
  return rows.map((row) => row.def);
}

describe.each(databases)("migration 064 (%s)", (_name, make) => {
  it("keeps the old sends and settings, and takes team sends with no project", async () => {
    const w = await at064(make);
    const { rows } = await w.db.query<{ kind: string }>(
      "SELECT kind FROM notify_sends ORDER BY kind",
    );
    expect(rows.map((row) => row.kind)).toEqual(["batch", "digest"]);
    await send(w.db, w.workspaceId, "team");
    await expect(send(w.db, w.workspaceId, "mention"), "an unknown kind").rejects.toThrow();
    const { rows: settings } = await w.db.query<{ guest: string; team: string | null }>(
      "SELECT guest_activity AS guest, team_activity AS team FROM member_notification_settings",
    );
    expect(settings).toEqual([{ guest: "daily", team: null }]);
  });

  it("lets either setting be the role's default (null), and checks the team one", async () => {
    const w = await at064(make);
    await w.db.query(
      `INSERT INTO member_notification_settings (user_id, workspace_id, team_activity)
       VALUES ($1, $2, 'off')`,
      [w.ben, w.workspaceId],
    );
    const { rows } = await w.db.query<{ guest: string | null }>(
      "SELECT guest_activity AS guest FROM member_notification_settings WHERE user_id = $1",
      [w.ben],
    );
    expect(rows).toEqual([{ guest: null }]);
    await expect(
      w.db.query("UPDATE member_notification_settings SET team_activity = 'daily'"),
      "no digest of team emails",
    ).rejects.toThrow();
  });

  it("absorbs a repeat before the claim, and queues it again after", async () => {
    const w = await at064(make);
    await queue(w.db, w, w.ben, "mention");
    const unique = await w.db
      .query(
        `INSERT INTO member_notifications (workspace_id, project_id, user_id, kind, comment_id)
         VALUES ($1, 'p1', $2, 'mention', 'c1') ON CONFLICT DO NOTHING RETURNING id`,
        [w.workspaceId, w.ben],
      )
      .then((result) => result.rows.length);
    expect(unique).toBe(0);
    await queue(w.db, w, w.ben, "assigned");
    await w.db.query("UPDATE member_notifications SET claimed_at = now()");
    await queue(w.db, w, w.ben, "mention");
    const { rows } = await w.db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM member_notifications",
    );
    expect(rows[0]?.count).toBe(3);
  });

  it("drops a member's queued rows and throttle with their membership", async () => {
    const w = await at064(make);
    await queue(w.db, w, w.ben, "assigned");
    await w.db.query(
      "INSERT INTO member_notify_throttle (user_id, workspace_id, last_claimed_at) VALUES ($1, $2, now())",
      [w.ben, w.workspaceId],
    );
    await w.db.query("DELETE FROM memberships WHERE user_id = $1", [w.ben]);
    for (const table of ["member_notifications", "member_notify_throttle"]) {
      const { rows } = await w.db.query(`SELECT 1 FROM ${table}`);
      expect(rows, table).toHaveLength(0);
    }
  });

  it("changes nothing when it runs again, and never swaps the CHECK a second time", async () => {
    const w = await at064(make);
    await queue(w.db, w, w.ben, "mention");
    await send(w.db, w.workspaceId, "team");
    const before = await kindCheck(w.db);
    expect(before).toEqual([expect.stringContaining("'team'")]);
    const { rows: oid } = await w.db.query<{ oid: number }>(KIND_CHECK_OID);
    expect(await migrate(w.db, UP_TO_064)).toEqual([]);
    await w.db.query(MIGRATIONS.find((m) => m.id === NEW[0])?.sql ?? "");
    expect(await kindCheck(w.db)).toEqual(before);
    const { rows: again } = await w.db.query<{ oid: number }>(KIND_CHECK_OID);
    expect(again, "the same constraint, not a new one").toEqual(oid);
    const { rows } = await w.db.query<{ count: number }>(
      "SELECT (SELECT count(*) FROM member_notifications) + (SELECT count(*) FROM notify_sends) AS count",
    );
    expect(Number(rows[0]?.count)).toBe(4);
  });
});
