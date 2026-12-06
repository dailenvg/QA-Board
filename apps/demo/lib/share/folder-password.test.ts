import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import * as unlockRoute from "@/app/api/s/[token]/unlock/route";
import {
  addEntries,
  addProject,
  createLink,
  entryTokenOf,
  folderWorld,
  linkProject,
  type FolderWorld,
} from "@/test/folder-link-fixture";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { routeFetch } from "@/test/route-fetch";
import { memberSeat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { removeFolderEntry, revokeFolderLink } from "../workspace/folder-links";
import { changeSharePassword, changeShareSettings } from "../workspace/share-links";
import { folderAccess, folderPassId, folderUnlocked } from "./folder-access";
import { issueGuestPass } from "./guest-pass";
import { invitationCard, invitationOf, openGuestFolder, openGuestShare } from "./guest-share";
import { migrate } from "./migrate";
import { shareServices } from "./server";
import { addressKey, MAX_FAILURES_PER_ADDRESS } from "./password-attempts";
import type { FolderClientView, FolderLinkRecord, LockedShare } from "./types";

/**
 * A folder link's own password and client name (4b-4 PR 7, B3, D8, D9): the team's routes, the
 * gates' order on a project's token (the folder link's first, then the project's own), the
 * unlock route for both, and the one per-address budget across review and folder links, on
 * PGlite and, with TEST_DATABASE_URL, on Postgres.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/share/server", async (importOriginal) => {
  const { createPostgresStore } = await import("./postgres-store");
  const { inlineBackend } = await import("./blob-backend");
  return {
    ...(await importOriginal<typeof ShareServerModule>()),
    shareServices: () =>
      Promise.resolve({
        store: createPostgresStore(holder.db as Database, false),
        blobs: inlineBackend,
      }),
  };
});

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

const FOLDER_PASSWORD = "folder words";
const PROJECT_PASSWORD = "project words";

const guestFetch = routeFetch();
const statusOf = async (path: string, cookie?: string) =>
  (await guestFetch(path, cookie ? { headers: { cookie } } : undefined)).status;

let addresses = 0;
/** An address of its own for each test, so the routes' in-memory brake never counts across them. */
const nextAddress = () => `203.0.113.${(addresses += 1)}`;

/** The unlock route, as a guest at `ip` holding `cookie` posts it. */
function unlock(token: string, password: string, ip: string, cookie = "") {
  return unlockRoute.POST(
    new Request(`http://localhost/api/s/${token}/unlock`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ password }),
    }),
    { params: Promise.resolve({ token }) },
  );
}

/** The unlock route's `GET`, as a guest holding `cookie` asks it. */
function lockQuery(token: string, cookie = "") {
  return unlockRoute.GET(
    new Request(`http://localhost/api/s/${token}/unlock`, {
      headers: { "x-forwarded-for": nextAddress(), ...(cookie ? { cookie } : {}) },
    }),
    { params: Promise.resolve({ token }) },
  );
}

/** The lock that stands first for a guest holding `cookie`, as the unlock route's `GET` says. */
async function standingLockOf(token: string, cookie = ""): Promise<LockedShare | null> {
  const response = await lockQuery(token, cookie);
  expect(response.status).toBe(200);
  return ((await response.json()) as { locked: LockedShare | null }).locked;
}

/** The pass an unlock set, as a `Cookie` header pair. */
function passOf(response: Response): string {
  const set = response.headers.get("set-cookie");
  if (!set) throw new Error("no pass");
  return set.split(";")[0] ?? "";
}

const both = (...cookies: string[]) => cookies.filter(Boolean).join("; ");

async function tries(db: Database, table: string): Promise<number> {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return rows[0]?.count ?? 0;
}

const SHARE_TRIES = "squint_share_password_attempts";
const FOLDER_TRIES = "folder_share_password_attempts";

describe.each(databases)("folder link password and client name (%s)", (_name, make) => {
  let world: FolderWorld;
  let base: string;
  let ip: string;

  /** The team's settings and password routes, as the owner. */
  const setPassword = (password: string | null) =>
    call("PUT", `${base}/password`, { cookie: world.owner.cookie, body: { password } });
  const setClient = (clientName: string | null) =>
    call("PATCH", `${base}/settings`, { cookie: world.owner.cookie, body: { clientName } });

  /** p1 on the folder link, with its token there; p1's own link has no password. */
  async function onLink() {
    const one = await linkProject(world, "p1");
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: one.shareId }]);
    return { one, link, token: entryTokenOf(link, one.shareId) };
  }

  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    holder.db = await make();
    world = await folderWorld(holder.db, "acme");
    await addProject(world, "p1");
    base = `/api/w/${world.owner.workspaceId}/folders/f1/share-link`;
    ip = nextAddress();
  });

  it("locks the list behind the folder link's password, until its pass", async () => {
    const { link } = await onLink();
    expect((await setPassword(FOLDER_PASSWORD)).status).toBe(200);
    expect(await statusOf(`/api/s/${link.token}/folder`)).toBe(401);
    expect(await openGuestFolder(link.token, null)).toMatchObject({
      locked: true,
      projectName: "Spring launch",
    });
    const wrong = await unlock(link.token, "not it at all", ip);
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "wrong-password" });
    expect(await tries(world.db, FOLDER_TRIES)).toBe(1);
    const right = await unlock(link.token, FOLDER_PASSWORD, ip);
    expect(right.status).toBe(200);
    expect(await right.json()).toMatchObject({
      locked: null,
      passExpiresAt: expect.any(Number) as unknown,
    });
    const pass = passOf(right);
    expect(await statusOf(`/api/s/${link.token}/folder`, pass)).toBe(200);
    expect(await openGuestFolder(link.token, pass)).toMatchObject({ locked: false });
    // The right password starts the address over on that link.
    expect(await tries(world.db, FOLDER_TRIES)).toBe(0);
  });

  it("refuses a 6th try at a folder link's password from one address, even the right one", async () => {
    const { link } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await unlock(link.token, "not it at all", ip)).status).toBe(401);
    }
    const refused = await unlock(link.token, FOLDER_PASSWORD, ip);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(14 * 60);
    expect(refused.headers.get("set-cookie")).toBeNull();
    expect((await unlock(link.token, FOLDER_PASSWORD, nextAddress())).status).toBe(200);
  });

  it("voids every folder pass with a new password, even the same one, and with none", async () => {
    const { link } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    const pass = passOf(await unlock(link.token, FOLDER_PASSWORD, ip));
    expect(await statusOf(`/api/s/${link.token}/folder`, pass)).toBe(200);
    await setPassword(FOLDER_PASSWORD);
    expect(await statusOf(`/api/s/${link.token}/folder`, pass)).toBe(401);
    const again = passOf(await unlock(link.token, FOLDER_PASSWORD, ip));
    expect(await statusOf(`/api/s/${link.token}/folder`, again)).toBe(200);
    await setPassword(null);
    expect(await statusOf(`/api/s/${link.token}/folder`)).toBe(200);
    // Without a password there's nothing to unlock: no pass, nothing counted.
    const open = await unlock(link.token, "anything", ip);
    expect(await open.json()).toEqual({ passExpiresAt: null, locked: null });
    expect(open.headers.get("set-cookie")).toBeNull();
  });

  it("answers a project's token with the folder's lock, even when the project has no password", async () => {
    const { token } = await onLink();
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    await setClient("Bravo");
    await setPassword(FOLDER_PASSWORD);
    expect(await statusOf(`/api/s/${token}`)).toBe(401);
    const locked = await openGuestShare(token, null);
    expect(locked).toEqual({
      locked: true,
      brand: expect.anything() as unknown,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    expect(invitationOf(locked)).toEqual({
      company: "acme",
      project: "Spring launch",
      client: "Bravo",
    });
    // The preview card has no pass either: the folder, never the project behind it.
    expect(await invitationCard(token)).toMatchObject({
      project: "Spring launch",
      client: "Bravo",
    });
    expect(JSON.stringify([locked, await invitationCard(token)])).not.toMatch(/Project p1|Alpha/);
  });

  it("checks a project's token's unlock against the folder link's password first, then the project's", async () => {
    const { link, token } = await onLink();
    await setClient("Bravo");
    await setPassword(FOLDER_PASSWORD);
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    // The project's password isn't the folder link's: counted at the folder link (066), not 037.
    expect((await unlock(token, PROJECT_PASSWORD, ip)).status).toBe(401);
    expect(await tries(world.db, FOLDER_TRIES)).toBe(1);
    expect(await tries(world.db, SHARE_TRIES)).toBe(0);
    const folder = await unlock(token, FOLDER_PASSWORD, ip);
    expect(folder.status).toBe(200);
    const next = (await folder.json()) as { locked: LockedShare | null };
    // Next, the project's own lock: its name, and the folder link's client (D8, D9).
    expect(next.locked).toEqual({
      brand: expect.anything() as unknown,
      projectName: "Project p1",
      clientName: "Bravo",
    });
    const folderPass = passOf(folder);
    expect(await statusOf(`/api/s/${link.token}/folder`, folderPass)).toBe(200);
    expect(await statusOf(`/api/s/${token}`, folderPass)).toBe(401);
    // With the folder pass, the same route checks the project's password (037).
    expect((await unlock(token, FOLDER_PASSWORD, ip, folderPass)).status).toBe(401);
    expect(await tries(world.db, SHARE_TRIES)).toBe(1);
    const project = await unlock(token, PROJECT_PASSWORD, ip, folderPass);
    expect(project.status).toBe(200);
    expect(await project.json()).toMatchObject({ locked: null });
    expect(await statusOf(`/api/s/${token}`, both(folderPass, passOf(project)))).toBe(200);
  });

  it("needs both the folder pass and the project's own for a protected project", async () => {
    const { one, token } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    const share = await world.services.store.byId(one.shareId);
    if (!share?.password) throw new Error("no password");
    const projectPass = issueGuestPass({ id: share.id, password: share.password }, Date.now());
    const projectCookie = `${projectPass.name}=${projectPass.value}`;
    const folderPass = passOf(await unlock(token, FOLDER_PASSWORD, ip));
    expect(await statusOf(`/api/s/${token}`)).toBe(401);
    expect(await statusOf(`/api/s/${token}`, projectCookie)).toBe(401);
    expect(await openGuestShare(token, projectCookie)).toMatchObject({
      projectName: "Spring launch",
    });
    expect(await statusOf(`/api/s/${token}`, folderPass)).toBe(401);
    expect(await openGuestShare(token, folderPass)).toMatchObject({ projectName: "Project p1" });
    expect(await statusOf(`/api/s/${token}`, both(folderPass, projectCookie))).toBe(200);
    // A project's own pass never opens the folder link's list.
    expect(await statusOf(`/api/s/${token.split(".")[0]}/folder`, projectCookie)).toBe(401);
    // The project's own link asks only for its own password.
    expect(await statusOf(`/api/s/${one.token}`, projectCookie)).toBe(200);
  });

  it("says which lock stands for a project's token: the folder's first, then the project's, then none", async () => {
    const { token } = await onLink();
    await setClient("Bravo");
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    const projectPass = passOf(await unlock(token, PROJECT_PASSWORD, ip));
    expect(await standingLockOf(token, projectPass)).toBeNull();
    // A new folder password: the folder's lock, naming the folder, never the project (B3).
    await setPassword(FOLDER_PASSWORD);
    const folderLock = await standingLockOf(token, projectPass);
    expect(folderLock).toEqual({
      brand: expect.anything() as unknown,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    expect(JSON.stringify(folderLock)).not.toContain("Project p1");
    const folderPass = passOf(await unlock(token, FOLDER_PASSWORD, ip, projectPass));
    expect(await standingLockOf(token, both(folderPass, projectPass))).toBeNull();
    // A new project password too: with the folder's pass, the project's own lock.
    await changeSharePassword(world.db, world.actor, "p1", "other project words", Date.now());
    expect(await standingLockOf(token, both(folderPass, projectPass))).toEqual({
      brand: expect.anything() as unknown,
      projectName: "Project p1",
      clientName: "Bravo",
    });
    // Unknown tokens answer as any guest route does.
    expect((await lockQuery("x".repeat(43))).status).toBe(404);
  });

  it("answers a bare folder token's unlock GET with the folder's lock, as its POST takes it", async () => {
    const { link } = await onLink();
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    await setClient("Bravo");
    expect(await standingLockOf(link.token)).toBeNull();
    await setPassword(FOLDER_PASSWORD);
    const locked = await standingLockOf(link.token);
    expect(locked).toEqual({
      brand: expect.anything() as unknown,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    expect(JSON.stringify(locked)).not.toMatch(/Project p1|Alpha/);
    const pass = passOf(await unlock(link.token, FOLDER_PASSWORD, ip));
    expect(await standingLockOf(link.token, pass)).toBeNull();
  });

  it("names the folder's lock first when the folder and the project both have passwords", async () => {
    const { token } = await onLink();
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    await setClient("Bravo");
    await setPassword(FOLDER_PASSWORD);
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    const locked = await standingLockOf(token);
    expect(locked).toEqual({
      brand: expect.anything() as unknown,
      projectName: "Spring launch",
      clientName: "Bravo",
    });
    expect(JSON.stringify(locked)).not.toMatch(/Project p1|Alpha/);
  });

  it("answers the unlock GET and POST with 404 paused while the workspace is suspended", async () => {
    const { one, link, token } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    await world.db.query("UPDATE workspaces SET suspended_at = now()");
    for (const [guestToken, password] of [
      [token, FOLDER_PASSWORD],
      [link.token, FOLDER_PASSWORD],
      [one.token, PROJECT_PASSWORD],
    ] as const) {
      const asked = await lockQuery(guestToken);
      expect(asked.status, guestToken).toBe(404);
      expect(await asked.json(), guestToken).toEqual({ error: "paused" });
      const posted = await unlock(guestToken, password, ip);
      expect(posted.status, guestToken).toBe(404);
      expect(posted.headers.get("set-cookie"), guestToken).toBeNull();
    }
  });

  it.each([
    [
      "removed from the folder link",
      (gone: FolderWorld) => removeFolderEntry(gone.db, gone.actor, "f1", "p1", Date.now()),
    ],
    [
      "whose project link is revoked",
      async (gone: FolderWorld, shareId: string) => gone.services.store.remove(shareId),
    ],
    [
      "on a revoked folder link",
      (gone: FolderWorld) => revokeFolderLink(gone.db, gone.actor, "f1", Date.now()),
    ],
  ] as const)("answers the unlock GET and POST with 404 for a project %s", async (_, end) => {
    const { one, token } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    await end(world, one.shareId);
    const asked = await lockQuery(token);
    expect(asked.status).toBe(404);
    expect(await asked.json()).toEqual({ error: "not-found" });
    const posted = await unlock(token, FOLDER_PASSWORD, ip);
    expect(posted.status).toBe(404);
    expect(posted.headers.get("set-cookie")).toBeNull();
  });

  it("keys the folder pass to the folder link's own id space, apart from every share's", async () => {
    const { link } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    const record = await linkRecord(link.token);
    const pass = issueGuestPass({ id: link.id, password: record.password! }, Date.now());
    expect(folderUnlocked(`${pass.name}=${pass.value}`, record, Date.now())).toBe(false);
    const right = issueGuestPass(
      { id: folderPassId(link.id), password: record.password! },
      Date.now(),
    );
    expect(folderUnlocked(`${right.name}=${right.value}`, record, Date.now())).toBe(true);
  });

  it("counts 25 review link and 5 folder link failures as one address's 30, and the reverse", async () => {
    const { one, link, token } = await onLink();
    await setPassword(FOLDER_PASSWORD);
    await changeSharePassword(world.db, world.actor, "p1", PROJECT_PASSWORD, Date.now());
    const { shares, links } = await otherLinks(world, 5);
    const folderPass = passOf(await unlock(link.token, FOLDER_PASSWORD, nextAddress()));
    // Failures at other links only, 5 each: neither link tried here has any of its own.
    const failAt = async (address: string, reviewLinks: number, folderLinks: number) => {
      const ipHash = addressKey(address, TEST_AUTH_SECRET);
      for (let index = 0; index < reviewLinks / 5; index += 1) {
        await seedTries(world.db, SHARE_TRIES, "share_id", shares[index] ?? "", ipHash, 5);
      }
      for (let index = 0; index < folderLinks / 5; index += 1) {
        await seedTries(world.db, FOLDER_TRIES, "link_id", links[index] ?? "", ipHash, 5);
      }
    };
    for (const [reviewLinks, folderLinks] of [
      [25, 5],
      [5, 25],
    ] as const) {
      const address = nextAddress();
      await failAt(address, reviewLinks, folderLinks);
      expect((await unlock(link.token, FOLDER_PASSWORD, address)).status).toBe(429);
      expect((await unlock(token, PROJECT_PASSWORD, address, folderPass)).status).toBe(429);
      expect((await unlock(one.token, PROJECT_PASSWORD, address)).status).toBe(429);
    }
    // One short of 30, both still go.
    const address = nextAddress();
    await failAt(address, 20, 5);
    await seedTries(
      world.db,
      SHARE_TRIES,
      "share_id",
      shares[4] ?? "",
      addressKey(address, TEST_AUTH_SECRET),
      4,
    );
    expect((await unlock(link.token, FOLDER_PASSWORD, address)).status).toBe(200);
    expect(MAX_FAILURES_PER_ADDRESS).toBe(30);
  });

  it("names the folder link's client in the list, the folder's lock screen and its preview", async () => {
    const { link, token } = await onLink();
    await changeShareSettings(world.db, world.actor, "p1", { clientName: "Alpha" }, Date.now());
    const saved = await setClient("  Bravo Studio  ");
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ clientName: "Bravo Studio" });
    const list = (await (
      await guestFetch(`/api/s/${link.token}/folder`)
    ).json()) as FolderClientView;
    expect(list.clientName).toBe("Bravo Studio");
    expect(await invitationCard(link.token)).toMatchObject({
      project: "Spring launch",
      client: "Bravo Studio",
    });
    // Open, a project through the folder names the folder link's client, and the project.
    expect(await invitationCard(token)).toMatchObject({
      project: "Project p1",
      client: "Bravo Studio",
    });
    await setPassword(FOLDER_PASSWORD);
    expect(await openGuestFolder(link.token, null)).toMatchObject({
      locked: true,
      projectName: "Spring launch",
      clientName: "Bravo Studio",
    });
    expect(await invitationCard(link.token)).toMatchObject({ client: "Bravo Studio" });
    // Cleared, it's "you" everywhere, never the project link's own.
    expect(await (await setClient("")).json()).toEqual({ clientName: null });
    expect(await openGuestFolder(link.token, null)).toMatchObject({ clientName: null });
    expect((await invitationCard(token))?.client).toBeNull();
  });

  it("lets only a member who can manage links change the settings or password", async () => {
    await onLink();
    const reader = await memberSeat(world.db, world.owner.workspaceId, []);
    for (const [method, path, body] of [
      ["PATCH", `${base}/settings`, { clientName: "Bravo" }],
      ["PUT", `${base}/password`, { password: FOLDER_PASSWORD }],
      ["PUT", `${base}/password`, { password: null }],
    ] as const) {
      const refused = await call(method, path, { cookie: reader.cookie, body });
      expect(refused.status, `${method} ${path}`).toBe(403);
    }
    const manager = await memberSeat(world.db, world.owner.workspaceId, ["review_links"]);
    expect(
      (
        await call("PATCH", `${base}/settings`, {
          cookie: manager.cookie,
          body: { clientName: "B" },
        })
      ).status,
    ).toBe(200);
    const { rows } = await world.db.query<{ client_name: string | null; password_hash: null }>(
      "SELECT client_name, password_hash FROM folder_share_links",
    );
    expect(rows).toEqual([{ client_name: "B", password_hash: null }]);
  });

  it("refuses a short or long password, a long name, and a folder without a link", async () => {
    expect((await setPassword(FOLDER_PASSWORD)).status).toBe(404);
    expect((await setClient("Bravo")).status).toBe(404);
    await onLink();
    expect((await setPassword("short")).status).toBe(400);
    expect((await setPassword("x".repeat(129))).status).toBe(400);
    expect((await setClient("x".repeat(81))).status).toBe(400);
    expect(
      (await call("PATCH", `${base}/settings`, { cookie: world.owner.cookie, body: {} })).status,
    ).toBe(400);
    const answered = await setPassword(FOLDER_PASSWORD);
    expect(await answered.json()).toEqual({
      hasPassword: true,
      passwordSetAt: expect.any(Number) as unknown,
    });
  });

  it("audits the settings and password, never the name or the password", async () => {
    await onLink();
    await setClient("Bravo Secretname");
    await setPassword(FOLDER_PASSWORD);
    await setPassword(null);
    const { rows } = await world.db.query(
      `SELECT action, target_type, target_id, meta FROM audit_log
       WHERE action LIKE 'folder_share.%' AND action NOT IN
         ('folder_share.created', 'folder_share.projects_added')
       ORDER BY id`,
    );
    expect(rows).toEqual([
      {
        action: "folder_share.settings_changed",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["clientName"] },
      },
      {
        action: "folder_share.password_set",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["password"] },
      },
      {
        action: "folder_share.password_removed",
        target_type: "folder",
        target_id: "f1",
        meta: { fields: ["password"] },
      },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Secretname|folder words/);
  });
});

/** The folder link's record as the guest routes resolve it, for its guest pass. */
async function linkRecord(token: string): Promise<FolderLinkRecord> {
  const record = await folderAccess((await shareServices()).store, token);
  if (!record) throw new Error("no link");
  return record;
}

/** `count` other review links' shares and folder links (rows only, for the tries' foreign keys). */
async function otherLinks(world: FolderWorld, count: number) {
  const shares: string[] = [];
  const links: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const share = `other-share-${index}`;
    const folder = `other-folder-${index}`;
    await world.db.query(
      `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
         expires_at)
       VALUES ($1, $1 || '-token', $1 || '-owner', '{}'::jsonb, 1, 1, 1)`,
      [share],
    );
    await world.db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, $2, $2)", [
      world.owner.workspaceId,
      folder,
    ]);
    await world.db.query(
      `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, token_sealed)
       VALUES ($1, $2, $3, $1 || '-hash', 'sealed')`,
      [`other-link-${index}`, world.owner.workspaceId, folder],
    );
    shares.push(share);
    links.push(`other-link-${index}`);
  }
  return { shares, links };
}

/** `count` failures by `ipHash` at a link, a minute ago. */
async function seedTries(
  db: Database,
  table: string,
  column: string,
  linkId: string,
  ipHash: string,
  count: number,
) {
  for (let index = 0; index < count; index += 1) {
    await db.query(`INSERT INTO ${table} (${column}, ip_hash, at) VALUES ($1, $2, $3)`, [
      linkId,
      ipHash,
      new Date(Date.now() - 60_000),
    ]);
  }
}
