import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as cronRoute from "@/app/api/cron/expire/route";
import type * as DatabaseModule from "@/lib/db/database";
import { PASSWORD } from "@/test/accounts-fixture";
import { guestComment, notifyWorld, outbox } from "@/test/notify-fixture";
import { deletionWorld, WORKSPACE_NAME } from "@/test/deletion-fixture";
import { addFolder, NOW, PNG, twoWorkspaces, URL_PROJECT } from "@/test/workspace-fixture";
import { ACCOUNT_DELETION_GRACE_MS, scheduleAccountDeletion } from "../account/account-deletion";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { claimInviteSends } from "../share/invite-limits";
import { addressKey, claimPasswordAttempt } from "../share/password-attempts";
import { createPostgresStore } from "../share/postgres-store";
import { RETENTION_MS } from "../share/retention";
import type { ShareServices } from "../share/server";
import { ARCHIVE_GRACE_MS, TRASH_GRACE_MS } from "./limits";
import { ENDED_INVITE_KEEP_MS } from "./members/prune-invites";
import { createProject, listProjects, listTrash, setArchived, trashProject } from "./projects";
import { storeInline } from "./uploads";

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

const SECRET = "cron-secret-for-tests";
const shares = globalThis as typeof globalThis & { squintShares?: Promise<ShareServices> };

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("GITHUB_TOKEN", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  shares.squintShares = undefined;
  vi.unstubAllEnvs();
});

describe("expiry cron: workspace steps", () => {
  it("deletes projects past their time in the trash, with their files, and keeps the rest", async () => {
    const { db, a } = await twoWorkspaces();
    holder.db = db;
    shares.squintShares = Promise.resolve({ store: createPostgresStore(db), blobs: inlineBackend });
    await addFolder(db, a.workspaceId);
    for (const id of ["old", "recent"]) {
      await createProject(db, a.workspaceId, URL_PROJECT(id), NOW);
      await storeInline(db, a.workspaceId, { projectId: id, key: "crop:c1" }, PNG);
    }
    await trashProject(db, a.workspaceId, "old", Date.now() - TRASH_GRACE_MS - 1);
    await trashProject(db, a.workspaceId, "recent", Date.now());

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({
      trash: 1,
      workspaceBlobs: 0,
      failed: { trash: false, workspaceBlobs: false },
    });
    expect((await listTrash(db, a.workspaceId)).map((project) => project.id)).toEqual(["recent"]);
    const { rows } = await db.query("SELECT project_id FROM workspace_blobs");
    expect(rows).toEqual([{ project_id: "recent" }]);
  });

  it("deletes archived projects whose date has come, with their files, and keeps the rest", async () => {
    const { db, a } = await twoWorkspaces();
    holder.db = db;
    shares.squintShares = Promise.resolve({ store: createPostgresStore(db), blobs: inlineBackend });
    await addFolder(db, a.workspaceId);
    for (const id of ["due", "recent"]) {
      await createProject(db, a.workspaceId, URL_PROJECT(id), NOW);
      await storeInline(db, a.workspaceId, { projectId: id, key: "crop:c1" }, PNG);
    }
    await setArchived(db, a.workspaceId, "due", true, Date.now() - ARCHIVE_GRACE_MS - 1);
    await setArchived(db, a.workspaceId, "recent", true, Date.now());

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({ archived: 1, failed: { archived: false } });
    expect((await listProjects(db, a.workspaceId)).map((project) => project.id)).toEqual([
      "recent",
    ]);
    const { rows } = await db.query("SELECT project_id FROM workspace_blobs");
    expect(rows).toEqual([{ project_id: "recent" }]);
  });

  it("deletes wrong review link passwords a day old, and keeps newer ones", async () => {
    const { db } = await twoWorkspaces();
    holder.db = db;
    shares.squintShares = Promise.resolve({ store: createPostgresStore(db), blobs: inlineBackend });
    await db.query(
      `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
         expires_at)
       VALUES ('locked', 'locked-token', 'locked-owner', '{}'::jsonb, $1, $1, $2)`,
      [Date.now(), Date.now() + RETENTION_MS],
    );
    const attempt = { shareId: "locked", ipHash: addressKey("198.51.100.7", "cron-test-secret") };
    const day = 24 * 60 * 60 * 1000;
    for (const at of [Date.now() - day - 1, Date.now() - day - 2, Date.now()]) {
      expect(await claimPasswordAttempt(db, attempt, at)).toMatchObject({ ok: true });
    }

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({
      passwordAttempts: 2,
      failed: { passwordAttempts: false },
    });
    const { rows } = await db.query("SELECT share_id FROM squint_share_password_attempts");
    expect(rows).toEqual([{ share_id: "locked" }]);
  });

  it("deletes invitation sends a day old, and keeps newer ones", async () => {
    const { db, a } = await twoWorkspaces();
    holder.db = db;
    shares.squintShares = Promise.resolve({ store: createPostgresStore(db), blobs: inlineBackend });
    const sender = { workspaceId: a.workspaceId, userId: a.userId };
    const day = 24 * 60 * 60 * 1000;
    await claimInviteSends(db, sender, 3, Date.now() - day - 1);
    await claimInviteSends(db, sender, 1, Date.now());

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({
      inviteSends: 3,
      failed: { inviteSends: false },
    });
    const { rows } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM squint_share_invite_sends",
    );
    expect(rows[0]?.count).toBe(1);
  });

  it("deletes workspace invites that ended 30 days ago, and their sends a day old", async () => {
    const { db, a } = await twoWorkspaces();
    holder.db = db;
    shares.squintShares = Promise.resolve({ store: createPostgresStore(db), blobs: inlineBackend });
    const day = 24 * 60 * 60 * 1000;
    const old = new Date(Date.now() - ENDED_INVITE_KEEP_MS - day);
    const recent = new Date(Date.now() - day);
    const later = new Date(Date.now() + day);
    let token = 0;
    const invite = (
      email: string,
      { accepted = null, revoked = null, expires = later }: Record<string, Date | null> = {},
    ) => {
      token += 1;
      return db.query(
        `INSERT INTO workspace_invites (workspace_id, email, token_hash, token_sealed, expires_at,
           accepted_at, revoked_at)
         VALUES ($1, $2, $3, 'x', $4, $5, $6)`,
        [a.workspaceId, email, String(token).padStart(64, "0"), expires, accepted, revoked],
      );
    };
    await invite("used-long-ago@x.test", { accepted: old });
    await invite("cancelled-long-ago@x.test", { revoked: old });
    await invite("expired-long-ago@x.test", { expires: old });
    await invite("used-lately@x.test", { accepted: recent });
    await invite("expired-lately@x.test", { expires: recent });
    await invite("open@x.test");
    await db.query(
      "INSERT INTO workspace_invite_sends (workspace_id, at) VALUES ($1, $2), ($1, $2), ($1, now())",
      [a.workspaceId, new Date(Date.now() - day - 1000)],
    );

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({
      memberInvites: 3,
      memberInviteSends: 2,
      failed: { memberInvites: false, memberInviteSends: false },
    });
    const { rows } = await db.query("SELECT email FROM workspace_invites ORDER BY email");
    expect(rows).toEqual([
      { email: "expired-lately@x.test" },
      { email: "open@x.test" },
      { email: "used-lately@x.test" },
    ]);
    const { rows: left } = await db.query("SELECT 1 FROM workspace_invite_sends");
    expect(left).toHaveLength(1);
  });

  it("deletes client activity email records 8 days old, sends in any state, and keeps newer ones", async () => {
    const { db } = await twoWorkspaces();
    holder.db = db;
    const world = await notifyWorld(db);
    await guestComment(world, "c-old");
    await guestComment(world, "c-new");
    for (const [state, age] of [
      ["sent", "9 days"],
      ["pending", "9 days"],
      ["sent", "7 days"],
    ]) {
      await db.query(
        `INSERT INTO notify_sends (id, kind, workspace_id, emails, email_count, state, created_at)
         VALUES (gen_random_uuid(), 'batch', $1, '[{"to":"ana@acme.test"}]', 1, $2,
           now() - $3::interval)`,
        [world.workspaceId, state, age],
      );
    }
    await db.query(
      "UPDATE guest_notifications SET created_at = now() - interval '9 days' WHERE item_id = 'c-old'",
    );

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({
      notifications: 3,
      failed: { notifications: false },
    });
    expect((await outbox(db, world.workspaceId)).map((row) => row.item_id)).toEqual(["c-new"]);
    const { rows } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM notify_sends",
    );
    expect(rows[0]?.count).toBe(1);
  });

  it("deletes accounts and workspaces whose 30 days are up, and keeps the rest", async () => {
    const world = await deletionWorld();
    holder.db = world.db;
    shares.squintShares = Promise.resolve({
      store: createPostgresStore(world.db),
      blobs: inlineBackend,
    });
    const confirm = { confirmText: WORKSPACE_NAME, currentPassword: PASSWORD, ip: "203.0.113.9" };
    await scheduleAccountDeletion(
      world.db,
      world.owner,
      confirm,
      Date.now() - ACCOUNT_DELETION_GRACE_MS - 1,
    );

    const response = await cronRoute.GET(
      new Request("http://localhost/api/cron/expire", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );

    expect(await response.json()).toMatchObject({ accounts: 1, failed: { accounts: false } });
    const { rows } = await world.db.query<{ id: string }>("SELECT id FROM workspaces");
    expect(rows).toEqual([{ id: world.other.workspaceId }]);
  });
});
