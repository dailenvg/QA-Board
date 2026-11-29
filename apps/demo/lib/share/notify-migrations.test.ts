import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { MIGRATIONS, migrate } from "./migrate";

const UP_TO_059 = MIGRATIONS.slice(0, 59);
const NEW = ["060_member_notification_settings", "061_notify_pipeline"];
/** Up to the last of `NEW`: later migrations have their own tests. */
const UP_TO_061 = MIGRATIONS.slice(0, 59 + NEW.length);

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

/** A database at 061 with a workspace, its owner, a project `p1` and its link `linked`. */
async function at061(make: () => Promise<Database>) {
  const db = await make();
  expect(await migrate(db, UP_TO_059)).toHaveLength(59);
  expect(await migrate(db, UP_TO_061)).toEqual(NEW);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id ?? "";
  const { rows: users } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ('ana@acme.test', 'x', 'company') RETURNING id",
  );
  const userId = users[0]?.id ?? "";
  await db.query("INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'owner')", [
    userId,
    workspaceId,
  ]);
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
  return { db, workspaceId, userId };
}

async function setting(db: Database, userId: string, workspaceId: string, value: string) {
  await db.query(
    `INSERT INTO member_notification_settings (user_id, workspace_id, guest_activity)
     VALUES ($1, $2, $3)`,
    [userId, workspaceId, value],
  );
}

async function enqueue(db: Database, workspaceId: string, item = "c1", kind = "comment") {
  const { rows } = await db.query(
    `INSERT INTO guest_notifications (workspace_id, project_id, share_id, kind, item_id)
     VALUES ($1, 'p1', 'linked', $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
    [workspaceId, kind, item],
  );
  return rows.length;
}

async function addSend(
  db: Database,
  workspaceId: string,
  fields: { count?: number; state?: string; kind?: string } = {},
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO notify_sends (id, kind, workspace_id, project_id, emails, email_count, state)
     VALUES ($1, $2, $3, 'p1', '[]'::jsonb, $4, $5)`,
    [id, fields.kind ?? "batch", workspaceId, fields.count ?? 1, fields.state ?? "pending"],
  );
  return id;
}

async function count(db: Database, table: string) {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return rows[0]?.count ?? 0;
}

describe.each(databases)("migrations 060 and 061 (%s)", (_name, make) => {
  it("keeps one setting per membership, of the three choices, and drops it with the membership", async () => {
    const { db, workspaceId, userId } = await at061(make);
    await expect(setting(db, userId, workspaceId, "weekly")).rejects.toThrow();
    await setting(db, userId, workspaceId, "daily");
    await expect(setting(db, userId, workspaceId, "off")).rejects.toThrow();
    await db.query("DELETE FROM memberships WHERE user_id = $1", [userId]);
    expect(await count(db, "member_notification_settings")).toBe(0);
  });

  it("refuses a setting for someone who isn't a member", async () => {
    const { db, workspaceId } = await at061(make);
    await expect(setting(db, randomUUID(), workspaceId, "immediate")).rejects.toThrow();
  });

  it("enqueues an item once, of the three kinds, on its own project only", async () => {
    const { db, workspaceId } = await at061(make);
    expect(await enqueue(db, workspaceId)).toBe(1);
    expect(await enqueue(db, workspaceId)).toBe(0);
    expect(await enqueue(db, workspaceId, "c1", "reply")).toBe(1);
    await expect(enqueue(db, workspaceId, "c2", "mention")).rejects.toThrow();
    await expect(
      db.query(
        `INSERT INTO guest_notifications (workspace_id, project_id, share_id, kind, item_id)
         VALUES ($1, 'p2', 'linked', 'comment', 'c3')`,
        [workspaceId],
      ),
    ).rejects.toThrow();
  });

  it("goes with its link or its project, and keeps the row when its send is pruned", async () => {
    const { db, workspaceId } = await at061(make);
    await enqueue(db, workspaceId);
    const sendId = await addSend(db, workspaceId);
    await db.query("UPDATE guest_notifications SET claimed_at = now(), send_id = $1", [sendId]);
    await db.query("INSERT INTO notify_throttle VALUES ($1, 'p1', now())", [workspaceId]);
    await db.query("DELETE FROM notify_sends WHERE id = $1", [sendId]);
    const { rows } = await db.query<{ send_id: string | null }>(
      "SELECT send_id FROM guest_notifications",
    );
    expect(rows).toEqual([{ send_id: null }]);
    await db.query("DELETE FROM squint_shares WHERE id = 'linked'");
    expect(await count(db, "guest_notifications")).toBe(0);
    await db.query("DELETE FROM projects WHERE id = 'p1'");
    expect(await count(db, "notify_throttle")).toBe(0);
  });

  it("keeps a send to 1-100 emails in a known state, and drops it with its workspace", async () => {
    const { db, workspaceId } = await at061(make);
    await expect(addSend(db, workspaceId, { count: 0 })).rejects.toThrow();
    await expect(addSend(db, workspaceId, { count: 101 })).rejects.toThrow();
    await expect(addSend(db, workspaceId, { state: "released" })).rejects.toThrow();
    await expect(addSend(db, workspaceId, { kind: "weekly" })).rejects.toThrow();
    await addSend(db, workspaceId, { count: 100, state: "held", kind: "digest" });
    await db.query("DELETE FROM workspaces WHERE id = $1", [workspaceId]);
    expect(await count(db, "notify_sends")).toBe(0);
  });

  it("changes nothing when it runs again", async () => {
    const { db, workspaceId, userId } = await at061(make);
    await setting(db, userId, workspaceId, "immediate");
    await enqueue(db, workspaceId);
    await addSend(db, workspaceId);
    expect(await migrate(db, UP_TO_061)).toEqual([]);
    for (const migration of NEW)
      await db.query(MIGRATIONS.find((m) => m.id === migration)?.sql ?? "");
    expect(await count(db, "member_notification_settings")).toBe(1);
    expect(await count(db, "guest_notifications")).toBe(1);
    expect(await count(db, "notify_sends")).toBe(1);
    const { rows: indexes } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM pg_indexes
       WHERE schemaname = current_schema() AND indexname IN (
         'notify_sends_due_idx', 'notify_sends_created_idx',
         'guest_notifications_pending_idx', 'guest_notifications_created_idx')`,
    );
    expect(indexes[0]?.count).toBe(4);
  });
});
