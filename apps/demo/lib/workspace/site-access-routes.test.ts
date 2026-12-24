import type { IncomingMessage } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type * as TicketAccessModule from "@/lib/live-proxy/ticket-access";
import type { Database } from "@/lib/db/database";
import {
  liveEnv,
  liveWorld,
  setSiteUrl,
  startLiveSite,
  type LiveSite,
  type LiveWorld,
} from "@/test/live-site-fixture";
import { memberSeat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";

/**
 * The site access route (D36, D37, F6, F7) as the dialog calls it: write-only
 * per kind, a check of the site after each Save, kinds-only audit entries.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null, forget: vi.fn() }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/live-proxy/ticket-access", async (importOriginal) => {
  const actual = await importOriginal<typeof TicketAccessModule>();
  return {
    ...actual,
    forgetTicketAccess: (projectId?: string) => {
      holder.forget(projectId);
      actual.forgetTicketAccess(projectId);
    },
  };
});

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");
const SECRET = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const PASSWORD = "hunter2-correct-horse";
const HEADER_VALUE = "preview-token-value-123";

let site: LiveSite;
let world: LiveWorld;
let address = 0;

beforeAll(async () => {
  site = await startLiveSite();
});

afterAll(() => site.close());

/** A site behind Vercel protection: 401 unless the bypass header holds `SECRET`. */
function protectedSite() {
  site.handle((request, response) => {
    const open = request.headers["x-vercel-protection-bypass"] === SECRET;
    response.statusCode = open ? 200 : 401;
    response.end(open ? "<p>in</p>" : "<p>login</p>");
  });
}

function stubEnv(extra: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(liveEnv(site, { PROJECT_AUTH_KEY: KEY, ...extra }))) {
    vi.stubEnv(name, value ?? "");
  }
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("SQUINT_CAPTURE_URL", "");
  stubEnv();
  site.requests.length = 0;
  holder.forget.mockClear();
  protectedSite();
  world = await liveWorld(`${site.origin}/`);
  holder.db = world.db;
});

const path = (projectId = "p1") =>
  `/api/w/${world.owner.workspaceId}/projects/${projectId}/site-access`;

/** Each write from an address of its own (the limit is per address). */
function send(method: string, body: unknown, cookie = world.owner.cookie, projectId = "p1") {
  address += 1;
  return call(method, path(projectId), {
    cookie,
    body,
    headers: { "x-forwarded-for": `198.51.100.${address % 250}` },
  });
}

const list = (cookie = world.owner.cookie) => call("GET", path(), { cookie });

async function auditRows() {
  const { rows } = await world.db.query<{ action: string; meta: unknown; target_id: string }>(
    `SELECT action, meta, target_id FROM audit_log
     WHERE action LIKE 'project.site_access%' ORDER BY id`,
  );
  return rows;
}

const VALUES = [SECRET, PASSWORD, HEADER_VALUE, KEY];

function expectNoValue(text: string) {
  for (const value of VALUES) expect(text).not.toContain(value);
}

describe("GET site access", () => {
  it("lists nothing at first", async () => {
    const response = await list();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ entries: [] });
  });

  it("describes each saved kind and never a value", async () => {
    const saved = await send("PUT", {
      vercel: { set: { secret: SECRET } },
      basic: { set: { username: "ana", password: PASSWORD } },
      header: { set: { name: "X-Preview-Token", value: HEADER_VALUE } },
    });
    expect(saved.status).toBe(200);
    const response = await list();
    const text = await response.text();
    expectNoValue(text);
    const body = JSON.parse(text) as { entries: Array<Record<string, unknown>> };
    expect(body.entries.map((entry) => ({ ...entry, updatedAt: 0 }))).toMatchInlineSnapshot(`
      [
        {
          "kind": "vercel",
          "readable": true,
          "updatedAt": 0,
          "updatedBy": null,
        },
        {
          "kind": "basic",
          "readable": true,
          "updatedAt": 0,
          "updatedBy": null,
        },
        {
          "headerName": "X-Preview-Token",
          "kind": "header",
          "readable": true,
          "updatedAt": 0,
          "updatedBy": null,
        },
      ]
    `);
  });

  it("names who saved it: any member may (D8)", async () => {
    const ana = await memberSeat(world.db, world.owner.workspaceId, undefined, "Ana");
    expect((await send("PUT", { vercel: { set: { secret: SECRET } } }, ana.cookie)).status).toBe(
      200,
    );
    const body = (await (await list()).json()) as { entries: Array<{ updatedBy: string }> };
    expect(body.entries[0]?.updatedBy).toBe("Ana");
  });

  it("says a kind needs re-entering once the key has changed", async () => {
    await send("PUT", {
      vercel: { set: { secret: SECRET } },
      header: { set: { name: "X-Preview-Token", value: HEADER_VALUE } },
    });
    stubEnv({ PROJECT_AUTH_KEY: OTHER_KEY });
    const body = (await (await list()).json()) as { entries: unknown[] };
    expect(body.entries).toEqual([
      expect.objectContaining({ kind: "vercel", readable: false }),
      { kind: "header", readable: false, updatedAt: expect.any(Number) as number, updatedBy: null },
    ]);
  });
});

describe("PUT site access", () => {
  it("saves a kind, checks the site with it and answers loads", async () => {
    const response = await send("PUT", { vercel: { set: { secret: SECRET } } });
    expect(response.status).toBe(200);
    const text = await response.text();
    expectNoValue(text);
    expect(JSON.parse(text)).toEqual({
      entries: [expect.objectContaining({ kind: "vercel", readable: true })],
      check: "loads",
    });
    const probe = site.requests.at(-1) as IncomingMessage;
    expect(probe.headers["x-vercel-protection-bypass"]).toBe(SECRET);
    expect(probe.headers["x-vercel-set-bypass-cookie"]).toBeUndefined();
  });

  it("answers login when the site still asks for one", async () => {
    const response = await send("PUT", {
      vercel: { set: { secret: "ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ" } },
    });
    expect(await response.json()).toMatchObject({ check: "login" });
  });

  it("answers unknown when the site can't be checked", async () => {
    site.handle((request) => request.socket.destroy());
    const response = await send("PUT", { vercel: { set: { secret: SECRET } } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ check: "unknown" });
  });

  it("keeps the kinds a Save leaves out, and sends each one saved", async () => {
    await send("PUT", { vercel: { set: { secret: SECRET } } });
    const response = await send("PUT", { basic: { set: { username: "ana", password: PASSWORD } } });
    const body = (await response.json()) as { entries: Array<{ kind: string }> };
    expect(body.entries.map((entry) => entry.kind)).toEqual(["vercel", "basic"]);
    const probe = site.requests.at(-1) as IncomingMessage;
    expect(probe.headers["x-vercel-protection-bypass"]).toBe(SECRET);
    expect(probe.headers.authorization).toBe(
      `Basic ${Buffer.from(`ana:${PASSWORD}`).toString("base64")}`,
    );
  });

  it("replaces a kind in place and clears another in the same Save", async () => {
    await send("PUT", {
      vercel: { set: { secret: SECRET } },
      header: { set: { name: "X-Preview-Token", value: HEADER_VALUE } },
    });
    const response = await send("PUT", {
      vercel: { clear: true },
      header: { set: { name: "X-Other", value: "v2" } },
    });
    const body = (await response.json()) as { entries: unknown[]; check: string };
    expect(body.entries).toEqual([
      expect.objectContaining({ kind: "header", headerName: "X-Other" }),
    ]);
    expect(body.check).toBe("login");
    const { rows } = await world.db.query("SELECT kind FROM project_site_access");
    expect(rows).toEqual([{ kind: "header" }]);
  });

  it("audits the kinds set and cleared, never a value", async () => {
    await send("PUT", {
      vercel: { set: { secret: SECRET } },
      basic: { set: { username: "ana", password: PASSWORD } },
    });
    await send("PUT", { vercel: { clear: true }, header: { clear: true } });
    const rows = await auditRows();
    expect(rows).toEqual([
      {
        action: "project.site_access_set",
        meta: { fields: [], kinds: ["vercel", "basic"] },
        target_id: "p1",
      },
      {
        action: "project.site_access_cleared",
        meta: { fields: [], kinds: ["vercel"] },
        target_id: "p1",
      },
    ]);
    expectNoValue(JSON.stringify(rows));
  });

  it.each([
    [{}, "at least one kind"],
    [{ vercel: { set: { secret: "short" } } }, "a bypass secret that isn't 32 letters and numbers"],
    [{ vercel: { set: { secret: SECRET }, clear: true } }, "a set and a clear at once"],
    [{ basic: { set: { username: "", password: "x" } } }, "an empty username"],
    [{ basic: { set: { username: "a", password: "x".repeat(257) } } }, "a password over 256"],
    [{ header: { set: { name: "Bad Name", value: "x" } } }, "a header name that isn't a token"],
    [{ header: { set: { name: "X-A", value: "a\r\nb" } } }, "a header value with a line break"],
    [{ header: { set: { name: "X-A", value: "x".repeat(2049) } } }, "a value over 2,048"],
    [{ other: { clear: true } }, "a kind it doesn't know"],
  ] as Array<[unknown, string]>)("refuses %j (%s) with nothing saved", async (body) => {
    const response = await send("PUT", body);
    expect(response.status).toBe(400);
    expect(await auditRows()).toEqual([]);
  });

  it.each(["Cookie", "host", "Content-Type", "X-Forwarded-For", "x-vercel-protection-bypass"])(
    "refuses a %s header Squint keeps for itself",
    async (name) => {
      const response = await send("PUT", { header: { set: { name, value: "x" } } });
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "header-denied" });
    },
  );

  it("refuses an Authorization header beside a username and password, saved or in the Save", async () => {
    const together = await send("PUT", {
      basic: { set: { username: "ana", password: PASSWORD } },
      header: { set: { name: "Authorization", value: "Bearer x" } },
    });
    expect(await together.json()).toEqual({ error: "authorization-conflict" });
    await send("PUT", { basic: { set: { username: "ana", password: PASSWORD } } });
    const later = await send("PUT", { header: { set: { name: "authorization", value: "x" } } });
    expect(later.status).toBe(422);
    expect(await later.json()).toEqual({ error: "authorization-conflict" });
    const cleared = await send("PUT", {
      basic: { clear: true },
      header: { set: { name: "Authorization", value: "Bearer x" } },
    });
    expect(cleared.status).toBe(200);
  });
});

describe("this instance's ticket access", () => {
  it("is forgotten for the project after a Save or a Remove, not after a refused Save", async () => {
    const refused = await send("PUT", { header: { set: { name: "Host", value: "x" } } });
    expect(refused.status).toBe(422);
    expect(holder.forget).not.toHaveBeenCalled();
    await send("PUT", { vercel: { set: { secret: SECRET } } });
    expect(holder.forget).toHaveBeenLastCalledWith("p1");
    holder.forget.mockClear();
    await send("DELETE", {});
    expect(holder.forget).toHaveBeenLastCalledWith("p1");
  });
});

describe("DELETE site access", () => {
  it("removes every kind and audits them", async () => {
    await send("PUT", {
      vercel: { set: { secret: SECRET } },
      header: { set: { name: "X-A", value: HEADER_VALUE } },
    });
    const response = await send("DELETE", {});
    expect(response.status).toBe(204);
    expect(await (await list()).json()).toEqual({ entries: [] });
    expect((await auditRows()).at(-1)).toEqual({
      action: "project.site_access_cleared",
      meta: { fields: [], kinds: ["vercel", "header"] },
      target_id: "p1",
    });
  });
});

describe("when site access applies", () => {
  it("is refused with live websites off (403), and kept for when they're on again", async () => {
    await send("PUT", { vercel: { set: { secret: SECRET } } });
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    for (const response of [
      await list(),
      await send("PUT", { vercel: { clear: true } }),
      await send("DELETE", {}),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "live-off" });
    }
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
    const body = (await (await list()).json()) as { entries: unknown[] };
    expect(body.entries).toEqual([expect.objectContaining({ kind: "vercel", readable: true })]);
  });

  it("is refused for an http project (422 https-only)", async () => {
    await setSiteUrl(world, "http://example.test/");
    const response = await send("PUT", { vercel: { set: { secret: SECRET } } });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "https-only" });
    expect((await list()).status).toBe(422);
  });

  it.each(["", "short", Buffer.alloc(31).toString("base64")])(
    "is unavailable (503) without a usable key (%j), never falling back to AUTH_SECRET",
    async (key) => {
      stubEnv({ PROJECT_AUTH_KEY: key });
      const response = await list();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "unavailable" });
    },
  );

  it("isn't used once the project's address moves to another site, nor deleted (§4.5)", async () => {
    await send("PUT", { vercel: { set: { secret: SECRET } } });
    const patch = (url: string) =>
      call("PATCH", `/api/w/${world.owner.workspaceId}/projects/p1`, {
        cookie: world.owner.cookie,
        body: { source: { kind: "url", url } },
      });
    expect((await patch("https://other-site.example/")).status).toBe(200);
    let body = (await (await list()).json()) as { entries: unknown[] };
    expect(body.entries).toEqual([expect.objectContaining({ kind: "vercel", readable: false })]);
    expect((await patch(`${site.origin}/`)).status).toBe(200);
    body = (await (await list()).json()) as { entries: unknown[] };
    expect(body.entries).toEqual([expect.objectContaining({ kind: "vercel", readable: true })]);
  });

  it("answers 404 for a project that isn't the workspace's", async () => {
    const response = await send("PUT", { vercel: { set: { secret: SECRET } } }, undefined, "p404");
    expect(response.status).toBe(404);
  });
});
