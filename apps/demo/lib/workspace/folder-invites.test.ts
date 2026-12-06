import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import {
  addEntries,
  addProject,
  createLink,
  folderWorld,
  linkProject,
  type FolderWorld,
} from "@/test/folder-link-fixture";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { memberSeat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import type { InviteBatch } from "../share/invite-email";
import { migrate } from "../share/migrate";
import { clientShare, signOffReview } from "../share/service";
import { sendFolderInvites } from "./folder-invites";
import {
  changeFolderLinkPassword,
  changeFolderLinkSettings,
  listFolderLinks,
  revokeFolderLink,
} from "./folder-links";
import { setArchived } from "./projects";
import { inviteeKey, sendInvites, type InviteDeps } from "./share-invites";
import { changeSharePassword, setCommentsPaused } from "./share-links";

/**
 * Emailing a folder link's invitation (4b-4 PR 8, D10): the folder's words and the count of
 * projects on its link, the rate limits shared with project links' invitations, members only on
 * a preview, the audit and the recount, and no project's closure in the way (D6). On PGlite and,
 * with TEST_DATABASE_URL, on Postgres.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const databases: Array<[string, () => Promise<Database>]> = [
  [
    "PGlite",
    async () => {
      const db = adaptPglite(new PGlite());
      await migrate(db);
      return db;
    },
  ],
  ...(TEST_DATABASE_URL
    ? [
        [
          "Postgres",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string);
            closers.push(() => fresh.close());
            await migrate(fresh.db);
            return fresh.db;
          },
        ] as [string, () => Promise<Database>],
      ]
    : []),
];

const HOUR = 60 * 60 * 1000;
const ENV = { AUTH_URL: "https://squint.test", EMAIL_FROM: "Squint <noreply@squint.test>" };
const ANA = ["ana@bravo.test"];

describe.each(databases)("emailing a folder link's invitation (%s)", (_name, make) => {
  let world: FolderWorld;
  let sent: InviteBatch[];
  let deps: InviteDeps;

  const send = (addresses: readonly string[], options: InviteDeps = deps, now = Date.now()) =>
    sendFolderInvites(world.db, world.actor, "f1", addresses, now, options);

  /** p1 and p2 on the folder link; p3 linked but not added; p4 with no link at all. */
  async function onLink() {
    const one = await linkProject(world, "p1");
    const two = await linkProject(world, "p2");
    await linkProject(world, "p3");
    const link = await createLink(world);
    await addEntries(world, [
      { projectId: "p1", shareId: one.shareId },
      { projectId: "p2", shareId: two.shareId },
    ]);
    return { one, two, link };
  }

  async function auditRows() {
    const { rows } = await world.db.query<{
      target_type: string;
      target_id: string;
      meta: { fields: string[]; linkId: string; recipients: string[] };
    }>(
      `SELECT target_type, target_id, meta FROM audit_log
       WHERE action = 'folder_share.invites_sent' ORDER BY id`,
    );
    return rows;
  }

  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL", "");
    holder.db = await make();
    world = await folderWorld(holder.db, "acme");
    for (const id of ["p1", "p2", "p3", "p4"]) await addProject(world, id);
    sent = [];
    deps = {
      send: vi.fn((batch: InviteBatch) => {
        sent.push(batch);
        return Promise.resolve();
      }),
      env: ENV,
      secret: TEST_AUTH_SECRET,
    };
  });

  it("sends the folder's words, the count of projects on its link, and its own link", async () => {
    const { link } = await onLink();
    await world.db.query("UPDATE workspaces SET name = 'Acme', from_email_name = 'Acme Team'");
    await changeFolderLinkSettings(world.db, world.actor, "f1", { clientName: "Bravo Co" }, 0);
    expect(await send(ANA)).toEqual({ ok: true, sent: 1, invitedCount: 1 });
    expect(sent).toEqual([
      {
        to: ANA,
        from: '"Acme Team via Squint" <noreply@squint.test>',
        details: {
          company: "Acme",
          folder: "Spring launch",
          // Four projects in the folder, two on its link: guests see two.
          projects: 2,
          client: "Bravo Co",
          link: `https://squint.test/s/${link.token}`,
          hasPassword: false,
        },
        brand: {
          iconUrl: expect.stringMatching(
            new RegExp(`^https://squint\\.test/api/s/${link.token}/brand/icon\\?v=`),
          ) as string,
          color: null,
        },
      },
    ]);
  });

  it("counts what guests see: an archived project drops out", async () => {
    await onLink();
    await setArchived(world.db, world.owner.workspaceId, "p2", true, Date.now());
    await send(ANA);
    expect(sent[0]?.details).toMatchObject({ projects: 1 });
  });

  it("refuses a link with no project on it before any limit, key, record or email", async () => {
    const one = await linkProject(world, "p1");
    await createLink(world);
    const ten = Array.from({ length: 10 }, (_, index) => `p${index}@bravo.test`);
    // Three tens: claimed, they'd use up the member's 20 and the workspace's 30 for the hour.
    for (let round = 0; round < 3; round += 1) {
      expect(await send(ten)).toEqual({ ok: false, reason: "empty" });
    }
    // Refused before the addresses are keyed, and before email-off or members-only.
    expect(await send(ANA, { ...deps, secret: "" })).toEqual({ ok: false, reason: "empty" });
    const deployed = { ...deps, env: { AUTH_URL: "https://squint.test", VERCEL: "1" } };
    expect(await send(ANA, deployed)).toEqual({ ok: false, reason: "empty" });
    expect(sent).toEqual([]);
    expect(await auditRows()).toEqual([]);

    // With a project on it, the hour's limits are all still there.
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    expect(await send(ten)).toMatchObject({ ok: true, sent: 10 });
    expect(await send(ten)).toMatchObject({ ok: true, sent: 10 });
    expect(sent[0]?.details).toMatchObject({ projects: 1 });

    // And again once the last project on it drops out.
    await setArchived(world.db, world.owner.workspaceId, "p1", true, Date.now());
    expect(await send(ANA)).toEqual({ ok: false, reason: "empty" });
    expect(sent).toHaveLength(2);
    expect(await auditRows()).toHaveLength(2);
  });

  it("says the folder link is protected, never its password, and not a project's", async () => {
    await onLink();
    await changeSharePassword(world.db, world.actor, "p1", "project words!", Date.now());
    await send(ANA);
    expect(sent[0]?.details.hasPassword).toBe(false);
    await changeFolderLinkPassword(world.db, world.actor, "f1", "folder words!", Date.now());
    await send(ANA);
    expect(sent[1]?.details.hasPassword).toBe(true);
    expect(JSON.stringify(sent)).not.toMatch(/folder words|project words/);
  });

  it("isn't refused by a closed, paused or finished project on the link (D6)", async () => {
    const { one } = await onLink();
    await setCommentsPaused(world.db, world.actor, "p2", true, Date.now());
    const share = await clientShare(world.services.store, one.token, Date.now());
    if (!share) throw new Error("no share");
    const signer = { id: "00000000-0000-4000-8000-000000000001", name: "Ana", note: null };
    await signOffReview(world.services, share, signer, Date.now());
    expect(await send(ANA)).toMatchObject({ ok: true, sent: 1 });
    // Every window long over, too.
    expect(await send(ANA, deps, Date.now() + 100 * HOUR)).toMatchObject({ ok: true });
    expect(sent).toHaveLength(2);
  });

  it("counts different people per link, recording only HMACs, and starts again on a new link", async () => {
    const { one, link } = await onLink();
    expect(await send(["ana@bravo.test", "leo@bravo.test"])).toMatchObject({ invitedCount: 2 });
    expect(await send(["ana@bravo.test", "mia@bravo.test"])).toMatchObject({
      sent: 2,
      invitedCount: 3,
    });
    const [listed] = await listFolderLinks(world.db, world.owner.workspaceId);
    expect(listed?.invitedCount).toBe(3);
    const rows = await auditRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      target_type: "folder",
      target_id: "f1",
      meta: {
        fields: ["invites"],
        linkId: link.id,
        recipients: [
          inviteeKey("ana@bravo.test", TEST_AUTH_SECRET),
          inviteeKey("leo@bravo.test", TEST_AUTH_SECRET),
        ],
      },
    });
    expect(JSON.stringify(rows)).not.toMatch(/@bravo\.test|ana|leo|mia/);
    // A project link's invitations never count toward the folder link's, nor the reverse.
    await sendInvites(world.db, world.actor, "p1", ["zoe@bravo.test"], Date.now(), deps);
    expect(await send(["ana@bravo.test"])).toMatchObject({ invitedCount: 3 });

    await revokeFolderLink(world.db, world.actor, "f1", Date.now());
    await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    expect(await send(["ana@bravo.test"])).toMatchObject({ invitedCount: 1 });
  });

  it("shares the hour's limits with project links' invitations, both ways", async () => {
    await onLink();
    const ten = Array.from({ length: 10 }, (_, index) => `p${index}@bravo.test`);
    await sendInvites(world.db, world.actor, "p1", ten, Date.now(), deps);
    await sendInvites(world.db, world.actor, "p1", ten, Date.now(), deps);
    expect(await send(["late@bravo.test"])).toEqual({
      ok: false,
      reason: "rate-limited",
      retryAfterSeconds: 3600,
    });
    expect(sent).toHaveLength(2);

    const other = await memberSeat(world.db, world.owner.workspaceId, ["review_links"]);
    const actor = { userId: other.userId, workspaceId: world.owner.workspaceId };
    const many = Array.from({ length: 10 }, (_, index) => `f${index}@bravo.test`);
    // The workspace's 30: 20 went above, 10 more fit, then a project send waits.
    expect(await sendFolderInvites(world.db, actor, "f1", many, Date.now(), deps)).toMatchObject({
      ok: true,
    });
    expect(
      await sendInvites(world.db, actor, "p1", ["late@bravo.test"], Date.now(), deps),
    ).toMatchObject({ ok: false, reason: "rate-limited" });
  });

  it("on a preview, only sends to the workspace's members and names the others", async () => {
    await onLink();
    const { rows } = await world.db.query<{ email: string }>(
      "SELECT email FROM users WHERE id = $1",
      [world.owner.userId],
    );
    const own = rows[0]?.email ?? "";
    const preview = { ...deps, env: { ...ENV, NEXT_PUBLIC_VERCEL_ENV: "preview" } };
    expect(await send([own, "ana@bravo.test"], preview)).toEqual({
      ok: false,
      reason: "members-only",
      addresses: ["ana@bravo.test"],
    });
    const onVercel = { ...deps, env: { ...ENV, VERCEL_ENV: "preview" } };
    expect(await send(ANA, onVercel)).toMatchObject({ reason: "members-only" });
    expect(sent).toEqual([]);
    expect(await auditRows()).toEqual([]);
    expect(await send([own], preview)).toMatchObject({ ok: true });
  });

  it("answers not-found without a link, after a revoke, and for another workspace", async () => {
    expect(await send(ANA)).toEqual({ ok: false, reason: "not-found" });
    await onLink();
    const outsider = await folderWorld(world.db, "other");
    expect(await sendFolderInvites(world.db, outsider.actor, "f1", ANA, Date.now(), deps)).toEqual({
      ok: false,
      reason: "not-found",
    });
    await revokeFolderLink(world.db, world.actor, "f1", Date.now());
    expect(await send(ANA)).toEqual({ ok: false, reason: "not-found" });
    expect(sent).toEqual([]);
  });

  it("records nothing when email is off or Resend refuses, and fails closed without AUTH_SECRET", async () => {
    await onLink();
    const deployed = { ...deps, env: { AUTH_URL: "https://squint.test", VERCEL: "1" } };
    expect(await send(ANA, deployed)).toEqual({ ok: false, reason: "email-off" });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { ...deps, send: () => Promise.reject(new Error("refused ana@bravo.test")) };
    expect(await send(ANA, failing)).toEqual({ ok: false, reason: "send-failed" });
    expect(JSON.stringify(error.mock.calls)).not.toContain("ana@bravo.test");
    await expect(send(ANA, { ...deps, secret: "" })).rejects.toThrow(/AUTH_SECRET/);
    expect(sent).toEqual([]);
    expect(await auditRows()).toEqual([]);
  });

  describe("its route", () => {
    const path = () => `/api/w/${world.owner.workspaceId}/folders/f1/share-link/invites`;
    const post = (addresses: unknown, cookie = world.owner.cookie) =>
      call("POST", path(), { cookie, body: { addresses } });

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
    });

    it("sends for a member who can manage links, and answers the count", async () => {
      expect((await post(ANA)).status).toBe(404);
      await onLink();
      const reader = await memberSeat(world.db, world.owner.workspaceId, []);
      expect((await post(ANA, reader.cookie)).status).toBe(403);
      const invalid = await post(["ana@bravo.test", "not an address"]);
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({
        error: "invalid-addresses",
        addresses: ["not an address"],
      });
      const manager = await memberSeat(world.db, world.owner.workspaceId, ["review_links"]);
      const answer = await post(
        ["Ana@Bravo.test", "ana@bravo.test ", "leo@bravo.test"],
        manager.cookie,
      );
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ sent: 2, invitedCount: 2 });
    });

    it("answers 409 empty while no project is on the link", async () => {
      await createLink(world);
      const empty = await post(ANA);
      expect(empty.status).toBe(409);
      expect(await empty.json()).toEqual({ error: "empty" });
      expect(await auditRows()).toEqual([]);
    });

    it("answers 404 once the link is revoked, and 403 members-only on a preview", async () => {
      await onLink();
      vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "preview");
      const outside = await post(ANA);
      expect(outside.status).toBe(403);
      expect(await outside.json()).toEqual({ error: "members-only", addresses: ANA });
      await revokeFolderLink(world.db, world.actor, "f1", Date.now());
      expect((await post(ANA)).status).toBe(404);
    });

    it("holds a send over the shared limits with Retry-After", async () => {
      await onLink();
      const ten = Array.from({ length: 10 }, (_, index) => `p${index}@bravo.test`);
      await sendInvites(world.db, world.actor, "p1", ten, Date.now(), deps);
      expect((await post(ten)).status).toBe(200);
      const held = await post(["late@bravo.test"]);
      expect(held.status).toBe(429);
      expect(held.headers.get("retry-after")).toBe("3600");
      expect(await held.json()).toEqual({ error: "rate-limited", retryAfterSeconds: 3600 });
    });
  });
});
