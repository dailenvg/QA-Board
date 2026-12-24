import { beforeEach, describe, expect, it, vi } from "vitest";
import { addProject } from "@/test/folder-link-fixture";
import { liveEnv, liveWorld, setSiteUrl, type LiveWorld } from "@/test/live-site-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { LiveEnv } from "../live/live-config";
import { openSecret } from "./sealed-secrets";
import {
  applySiteAccess,
  listSiteAccess,
  memberCaptureAccess,
  openSiteAccess,
  shareCaptureAccess,
  siteAccessContext,
  siteAccessKeyOf,
  siteAccessTarget,
  usableSiteAccess,
  type SiteAccessTarget,
} from "./site-access";

/** Sealing and opening site access (D7, D36, D37, D38), below the route. */

const SITE = "http://127.0.0.1:4555";
const KEY = Buffer.alloc(32, 3).toString("base64");
const SECRET = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const env: LiveEnv = liveEnv({ origin: SITE }, { PROJECT_AUTH_KEY: KEY });
/** Another site the project's address can be changed to (never reached here). */
const ELSEWHERE = "https://other-site.example";

let world: LiveWorld;
let target: SiteAccessTarget;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  world = await liveWorld(`${SITE}/pricing`);
  const found = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
  if (typeof found === "string") throw new Error(found);
  target = found;
  const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
  await applySiteAccess(
    world.db,
    actor,
    target,
    {
      vercel: { set: { secret: SECRET } },
      basic: { set: { username: "ana", password: "pw" } },
    },
    Date.now(),
  );
});

async function sealedOf(kind: string): Promise<string> {
  const { rows } = await world.db.query<{ sealed: string }>(
    "SELECT sealed FROM project_site_access WHERE project_id = 'p1' AND kind = $1",
    [kind],
  );
  return rows[0]?.sealed ?? "";
}

describe("sealed site access", () => {
  it("seals each kind under PROJECT_AUTH_KEY, bound to its project, kind and origin", async () => {
    const sealed = await sealedOf("vercel");
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain(SECRET);
    const key = siteAccessKeyOf(env);
    if (!key) throw new Error("no key");
    expect(siteAccessContext("p1", "vercel", SITE)).toBe(`project-site-access:p1:vercel:${SITE}`);
    expect(JSON.parse(openSecret(sealed, siteAccessContext("p1", "vercel", SITE), key))).toEqual({
      secret: SECRET,
    });
    expect(() => openSecret(sealed, siteAccessContext("p2", "vercel", SITE), key)).toThrow();
    expect(() => openSecret(sealed, siteAccessContext("p1", "header", SITE), key)).toThrow();
    expect(() => openSecret(sealed, siteAccessContext("p1", "vercel", ELSEWHERE), key)).toThrow();
  });

  it("records the origin each kind was saved for", async () => {
    const { rows } = await world.db.query<{ kind: string; origin: string }>(
      "SELECT kind, origin FROM project_site_access ORDER BY kind",
    );
    expect(rows).toEqual([
      { kind: "basic", origin: SITE },
      { kind: "vercel", origin: SITE },
    ]);
  });

  it("doesn't open a row copied to another project or kind", async () => {
    await addProject(world, "p2");
    await world.db.query(
      `INSERT INTO project_site_access (project_id, kind, origin, sealed)
       VALUES ('p2', 'vercel', $1, $2)`,
      [SITE, await sealedOf("vercel")],
    );
    await world.db.query(
      `INSERT INTO project_site_access (project_id, kind, origin, sealed)
       VALUES ('p1', 'header', $1, $2)`,
      [SITE, await sealedOf("vercel")],
    );
    expect(await openSiteAccess(world.db, { ...target, projectId: "p2" })).toEqual({});
    expect(await openSiteAccess(world.db, target)).toEqual({
      vercel: { secret: SECRET },
      basic: { username: "ana", password: "pw" },
    });
    const listed = await listSiteAccess(world.db, target);
    expect(listed.find((entry) => entry.kind === "header")).toMatchObject({ readable: false });
  });

  it("doesn't open a row whose origin was edited to the project's new one", async () => {
    await setSiteUrl(world, `${ELSEWHERE}/pricing`);
    await world.db.query("UPDATE project_site_access SET origin = $1", [ELSEWHERE]);
    const moved = { ...target, origin: ELSEWHERE };
    expect(await openSiteAccess(world.db, moved)).toEqual({});
    expect(
      await usableSiteAccess(world.db, { projectId: "p1", siteUrl: ELSEWHERE, liveOn: true }, env),
    ).toBeNull();
    expect((await listSiteAccess(world.db, moved)).map((entry) => entry.readable)).toEqual([
      false,
      false,
    ]);
  });
});

describe("a project whose address moves to another site (§4.5)", () => {
  const elsewhereTarget = async () => {
    const found = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
    if (typeof found === "string") throw new Error(found);
    return found;
  };

  it("sends what was saved for its old origin nowhere, and lists it as needing re-entering", async () => {
    await setSiteUrl(world, `${ELSEWHERE}/pricing`);
    const moved = await elsewhereTarget();
    expect(moved.origin).toBe(ELSEWHERE);
    expect(
      await usableSiteAccess(world.db, { projectId: "p1", siteUrl: ELSEWHERE, liveOn: true }, env),
    ).toBeNull();
    const url = new URL(`${ELSEWHERE}/pricing`);
    expect(await memberCaptureAccess(world.db, world.owner.workspaceId, "p1", url, env)).toBeNull();
    expect(await shareCaptureAccess(world.db, world.linked.shareId, url, env)).toBeNull();
    expect(await listSiteAccess(world.db, moved)).toEqual([
      expect.objectContaining({ kind: "vercel", readable: false }),
      expect.objectContaining({ kind: "basic", readable: false }),
    ]);
    // Nothing was deleted: the rows are still there, for the old origin.
    expect(await sealedOf("vercel")).toMatch(/^v1\./);
  });

  it("uses it again once the address is back", async () => {
    await setSiteUrl(world, `${ELSEWHERE}/pricing`);
    await setSiteUrl(world, `${SITE}/pricing`);
    expect(
      await usableSiteAccess(world.db, { projectId: "p1", siteUrl: SITE, liveOn: true }, env),
    ).toEqual({ vercel: { secret: SECRET }, basic: { username: "ana", password: "pw" } });
    expect(
      await memberCaptureAccess(world.db, world.owner.workspaceId, "p1", new URL(SITE), env),
    ).toMatchObject({ origin: SITE });
  });

  it("seals a kind saved there for the new origin, and leaves a kept one unused", async () => {
    await setSiteUrl(world, `${ELSEWHERE}/pricing`);
    const moved = await elsewhereTarget();
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    const change = { basic: { set: { username: "bo", password: "new" } } };
    await applySiteAccess(world.db, actor, moved, change, Date.now());
    expect(await openSiteAccess(world.db, moved)).toEqual({
      basic: { username: "bo", password: "new" },
    });
    const { rows } = await world.db.query<{ kind: string; origin: string }>(
      "SELECT kind, origin FROM project_site_access ORDER BY kind",
    );
    expect(rows).toEqual([
      { kind: "basic", origin: ELSEWHERE },
      { kind: "vercel", origin: SITE },
    ]);
  });

  it("counts only usable kinds against a custom Authorization header", async () => {
    await setSiteUrl(world, `${ELSEWHERE}/pricing`);
    const moved = await elsewhereTarget();
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    const header = { header: { set: { name: "Authorization", value: "Bearer t" } } };
    // The username and password are for the old origin: never sent here, so no conflict.
    expect(await applySiteAccess(world.db, actor, moved, header, Date.now())).toEqual({
      set: ["header"],
      cleared: [],
    });
    const basic = { basic: { set: { username: "bo", password: "new" } } };
    expect(await applySiteAccess(world.db, actor, moved, basic, Date.now())).toBe(
      "authorization-conflict",
    );
  });
});

describe("usableSiteAccess", () => {
  const usable = (siteUrl: string, liveOn: boolean, at: LiveEnv = env) =>
    usableSiteAccess(world.db, { projectId: "p1", siteUrl, liveOn }, at);

  it("opens what's saved for the project's https (or e2e stub) origin, with live websites on", async () => {
    expect(await usable(SITE, true)).toEqual({
      vercel: { secret: SECRET },
      basic: { username: "ana", password: "pw" },
    });
  });

  it("is null with live websites off, for http, or without a usable key", async () => {
    expect(await usable(SITE, false)).toBeNull();
    expect(await usable("http://example.test", true)).toBeNull();
    expect(await usable(SITE, true, { ...env, PROJECT_AUTH_KEY: "" })).toBeNull();
    expect(await usable(SITE, true, { ...env, SQUINT_LIVE_ALLOW_LOCAL: "" })).toBeNull();
  });
});

describe("capture access (D38)", () => {
  const capture = (url: string, at: LiveEnv = env) =>
    memberCaptureAccess(world.db, world.owner.workspaceId, "p1", new URL(url), at);

  it("gives a local capture the project's access for its own origin only", async () => {
    expect(await capture(`${SITE}/pricing`)).toEqual({
      origin: SITE,
      access: { vercel: { secret: SECRET }, basic: { username: "ana", password: "pw" } },
    });
    expect(await capture("http://127.0.0.1:4556/pricing")).toBeNull();
  });

  it("gives nothing to a capture sent to the capture service", async () => {
    expect(await capture(SITE, { ...env, SQUINT_CAPTURE_URL: "https://capture.test" })).toBeNull();
  });

  it("gives nothing with live websites off or for an http project", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    expect(await capture(SITE)).toBeNull();
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
    await setSiteUrl(world, "http://example.test/");
    expect(await capture("http://example.test/")).toBeNull();
  });

  it("gives a guest's capture through the review link its project's access", async () => {
    expect(await shareCaptureAccess(world.db, world.linked.shareId, new URL(SITE), env)).toEqual({
      origin: SITE,
      access: expect.objectContaining({ vercel: { secret: SECRET } }) as unknown,
    });
    expect(await shareCaptureAccess(world.db, "no-such-share", new URL(SITE), env)).toBeNull();
  });
});
