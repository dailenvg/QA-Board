import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_APP_ORIGIN,
  liveEnv,
  liveWorld,
  setSiteUrl,
  startLiveSite,
  type LiveSite,
  type LiveWorld,
} from "@/test/live-site-fixture";
import { memberSeat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { applySiteAccess, siteAccessTarget } from "../workspace/site-access";
import { ticketLabelOf } from "./host-routing";
import { guestReason, liveUpstreamDeps, mintTicket, type MintFor, type MintOptions } from "./mint";
import { resolveTicket, ticketHash } from "./tickets";
import { UPSTREAM_LIMITS } from "./upstream";

let site: LiveSite;
let world: LiveWorld;
const now = Date.now();

beforeAll(async () => {
  site = await startLiveSite();
});

afterAll(() => site.close());

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  site.requests.length = 0;
  site.handle((_request, response) => response.end("<p>hi</p>"));
  world = await liveWorld(`${site.origin}/pricing?plan=pro#faq`);
});

const asMember = (): Extract<MintFor, { kind: "member" }> => ({
  kind: "member",
  userId: world.owner.userId,
  workspaceId: world.owner.workspaceId,
  projectId: "p1",
});
const asGuest = (): Extract<MintFor, { kind: "guest" }> => ({
  kind: "guest",
  shareId: world.linked.shareId,
  folderLinkId: null,
});

function mint(mintFor: MintFor = asMember(), options: Partial<MintOptions> = {}) {
  return mintTicket(world.db, mintFor, {
    headers: new Headers(),
    now,
    env: liveEnv(site),
    ...options,
  });
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe("mintTicket", () => {
  it("mints a ticket whose frame opens at the project's own page on its ticket host", async () => {
    const result = await mint();
    if (result.kind !== "minted") throw new Error(`expected a ticket, got ${result.kind}`);
    const src = new URL(result.src);
    const label = ticketLabelOf(src.host, { protocol: "http:", host: "live.localhost:3100" });
    expect(label).not.toBeNull();
    expect(src.protocol).toBe("http:");
    expect(`${src.pathname}${src.search}${src.hash}`).toBe("/pricing?plan=pro#faq");
    expect(result.expiresAt).toBe(now + 8 * 60 * 60 * 1000);
    expect(await resolveTicket(world.db, ticketHash(label ?? ""), now)).toMatchObject({
      kind: "valid",
      ticket: { projectId: "p1", guest: false, upstreamOrigin: site.origin },
    });
  });

  it("checks the site with the browser's user agent and languages, and nothing else of its", async () => {
    const headers = new Headers({
      "user-agent": "Browser/1.0",
      "accept-language": "fr",
      cookie: "session=secret",
      authorization: "Bearer secret",
      referer: "http://127.0.0.1:3100/w/acme",
    });
    expect(await mint(asMember(), { headers })).toMatchObject({ kind: "minted" });
    expect(site.requests).toHaveLength(1);
    const [probe] = site.requests;
    expect(probe?.method).toBe("GET");
    expect(probe?.url).toBe("/pricing?plan=pro");
    expect(probe?.headers).toMatchObject({ "user-agent": "Browser/1.0", "accept-language": "fr" });
    expect(probe?.headers).not.toHaveProperty("cookie");
    expect(probe?.headers).not.toHaveProperty("authorization");
    expect(probe?.headers).not.toHaveProperty("referer");
  });

  it("takes the app's origin from AUTH_URL, never from the request", async () => {
    const headers = new Headers({
      origin: "https://evil.example",
      host: "evil.example",
      "x-forwarded-host": "evil.example",
    });
    await mint(asMember(), { headers });
    const { rows } = await world.db.query<{ app_origin: string }>(
      "SELECT app_origin FROM live_tickets",
    );
    expect(rows).toEqual([{ app_origin: LIVE_APP_ORIGIN }]);
  });

  it("mints for a guest of the project's link, marked as a guest's", async () => {
    const result = await mint(asGuest());
    if (result.kind !== "minted") throw new Error(`expected a ticket, got ${result.kind}`);
    const { rows } = await world.db.query("SELECT user_id, share_id FROM live_tickets");
    expect(rows).toEqual([{ user_id: null, share_id: world.linked.shareId }]);
  });

  it("mints for any member, read-only ones too", async () => {
    const reader = await memberSeat(world.db, world.owner.workspaceId, []);
    const result = await mint({ ...asMember(), userId: reader.userId });
    expect(result).toMatchObject({ kind: "minted" });
  });

  it("knows no project of another workspace, a trashed one, or one in a closed workspace", async () => {
    expect(await mint({ ...asMember(), workspaceId: crypto.randomUUID() })).toEqual({
      kind: "not-found",
    });
    expect(await mint({ ...asMember(), projectId: "p2" })).toEqual({ kind: "not-found" });
    expect(await mint({ ...asGuest(), shareId: "nope" })).toEqual({ kind: "not-found" });
    await world.db.query("UPDATE workspaces SET suspended_at = now()");
    expect(await mint()).toEqual({ kind: "not-found" });
    await world.db.query("UPDATE workspaces SET suspended_at = NULL");
    await world.db.query("UPDATE projects SET deleted_at = now()");
    expect(await mint()).toEqual({ kind: "not-found" });
    expect(site.requests).toHaveLength(0);
  });

  it("is off while the workspace's live websites are", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    expect(await mint()).toEqual({ kind: "refused", reason: "off" });
    expect(site.requests).toHaveLength(0);
  });

  it.each([
    ["no live domain is set", { SQUINT_LIVE_DOMAIN: "" }, null],
    ["the live domain is the app's own", { SQUINT_LIVE_DOMAIN: "127.0.0.1" }, null],
    ["the project is pages", {}, `UPDATE projects SET source = '{"kind":"pages"}'`],
    ["the project is archived", {}, "UPDATE projects SET archived_at = now()"],
    [
      "the site isn't http(s)",
      {},
      `UPDATE projects SET source = '{"kind":"url","url":"ftp://x.example/"}'`,
    ],
  ])("is unavailable when %s", async (_case, env, change) => {
    if (change) await world.db.query(change);
    expect(await mint(asMember(), { env: liveEnv(site, env) })).toEqual({
      kind: "refused",
      reason: "unavailable",
    });
    expect(site.requests).toHaveLength(0);
  });

  it.each([
    ["a private address", "http://10.0.0.1/"],
    ["loopback on another port", "http://127.0.0.1:9/"],
    ["localhost", "http://localhost/"],
    ["a port other than 80 and 443", "https://acme.example:8443/"],
  ])("refuses %s before asking it anything", async (_case, url) => {
    await setSiteUrl(world, url);
    expect(await mint()).toEqual({ kind: "refused", reason: "private-host" });
  });

  it("reaches loopback only through the escape, never on Vercel", async () => {
    for (const env of [
      { SQUINT_LIVE_ALLOW_LOCAL: "" },
      { VERCEL: "1" },
      { VERCEL_ENV: "preview" },
    ]) {
      expect(await mint(asMember(), { env: liveEnv(site, env) })).toEqual({
        kind: "refused",
        reason: "private-host",
      });
    }
    expect(site.requests).toHaveLength(0);
  });

  it("calls a site that doesn't answer unreachable", async () => {
    const origin = `http://127.0.0.1:${await closedPort()}`;
    await setSiteUrl(world, `${origin}/`);
    expect(await mint(asMember(), { env: liveEnv({ origin }) })).toEqual({
      kind: "refused",
      reason: "unreachable",
    });
  });

  it("gives up on a site that doesn't answer in time", async () => {
    site.handle(() => undefined);
    const limits = { ...UPSTREAM_LIMITS, headersMs: 50, totalMs: 50 };
    expect(await mint(asMember(), { upstream: { limits } })).toEqual({
      kind: "refused",
      reason: "timeout",
    });
  });

  it("calls a page larger than the cap too large", async () => {
    site.handle((_request, response) => {
      response.writeHead(200, { "content-type": "text/html", "content-length": "100" });
      response.end("x".repeat(100));
    });
    const limits = { ...UPSTREAM_LIMITS, htmlBytes: 10 };
    expect(await mint(asMember(), { upstream: { limits } })).toEqual({
      kind: "refused",
      reason: "too-large",
    });
  });

  it("calls a site behind a login protected", async () => {
    site.handle((_request, response) => {
      response.writeHead(401, { "www-authenticate": 'Basic realm="staging"' });
      response.end();
    });
    expect(await mint()).toEqual({ kind: "refused", reason: "protected" });
  });

  it("gets past a login with the project's site access, on every hop of the check", async () => {
    const secret = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const env = liveEnv(site, { PROJECT_AUTH_KEY: Buffer.alloc(32, 5).toString("base64") });
    site.handle((request, response) => {
      const open = request.headers["x-vercel-protection-bypass"] === secret;
      if (open && request.url === "/pricing?plan=pro") response.writeHead(302, { location: "/in" });
      else response.writeHead(open ? 200 : 401);
      response.end();
    });
    expect(await mint(asMember(), { env })).toEqual({ kind: "refused", reason: "protected" });
    const target = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
    if (typeof target === "string") throw new Error(target);
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    await applySiteAccess(world.db, actor, target, { vercel: { set: { secret } } }, now);
    site.requests.length = 0;
    expect(await mint(asMember(), { env })).toMatchObject({ kind: "minted" });
    expect(await mint(asGuest(), { env })).toMatchObject({ kind: "minted" });
    expect(site.requests.map((request) => request.url)).toEqual([
      "/pricing?plan=pro",
      "/in",
      "/pricing?plan=pro",
      "/in",
    ]);
    // Without the key the saved access can't be opened, so the site's login shows again.
    expect(await mint(asMember())).toEqual({ kind: "refused", reason: "protected" });
  });

  it("sends nothing saved for another origin the project had, to the site it has now (§4.5)", async () => {
    const secret = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const env = liveEnv(site, { PROJECT_AUTH_KEY: Buffer.alloc(32, 5).toString("base64") });
    site.handle((request, response) => {
      response.writeHead(request.headers["x-vercel-protection-bypass"] === secret ? 200 : 401);
      response.end();
    });
    // Saved while the project was another site's, then its address changed to this one.
    await setSiteUrl(world, "https://other-site.example/pricing");
    const elsewhere = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
    if (typeof elsewhere === "string") throw new Error(elsewhere);
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    await applySiteAccess(world.db, actor, elsewhere, { vercel: { set: { secret } } }, now);
    await setSiteUrl(world, `${site.origin}/pricing?plan=pro`);
    site.requests.length = 0;
    expect(await mint(asMember(), { env })).toEqual({ kind: "refused", reason: "protected" });
    expect(site.requests.length).toBeGreaterThan(0);
    for (const request of site.requests) {
      expect(request.headers).not.toHaveProperty("x-vercel-protection-bypass");
    }
  });

  it("follows the site's own redirects, as a browser would, but not one to another site", async () => {
    site.handle((request, response) => {
      if (request.url === "/pricing?plan=pro") {
        response.writeHead(302, { location: "/home" });
      } else if (request.url === "/home") {
        response.writeHead(301, { location: "https://elsewhere.example/" });
      }
      response.end();
    });
    expect(await mint()).toEqual({ kind: "refused", reason: "left-site" });
    expect(site.requests.map((request) => request.url)).toEqual(["/pricing?plan=pro", "/home"]);
  });

  it("mints for a site that answers with an error page: the frame shows it", async () => {
    for (const status of [404, 500, 403]) {
      site.handle((_request, response) => {
        response.writeHead(status);
        response.end();
      });
      expect(await mint()).toMatchObject({ kind: "minted" });
    }
  });

  it("stores nothing when it refuses", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    await mint();
    const { rows } = await world.db.query("SELECT 1 FROM live_tickets");
    expect(rows).toHaveLength(0);
  });
});

describe("guestReason", () => {
  it("tells a guest only whether to try again (D41)", () => {
    expect(guestReason("timeout")).toBe("retry");
    expect(guestReason("unreachable")).toBe("retry");
    for (const reason of ["off", "private-host", "protected", "too-large", "left-site"] as const) {
      expect(guestReason(reason)).toBe("unavailable");
    }
  });
});

describe("liveUpstreamDeps", () => {
  it("opens the stub's origin only off Vercel, with a local live domain", () => {
    expect(liveUpstreamDeps(liveEnv(site))).toEqual({ localOrigin: site.origin });
    expect(liveUpstreamDeps(liveEnv(site, { VERCEL: "1" }))).toEqual({});
    expect(
      liveUpstreamDeps(liveEnv(site, { SQUINT_LIVE_DOMAIN: "live.squintreview.app" })),
    ).toEqual({});
  });
});
