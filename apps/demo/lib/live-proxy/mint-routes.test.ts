import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as guestLiveRoute from "@/app/api/s/[token]/live/route";
import * as unlockRoute from "@/app/api/s/[token]/unlock/route";
import type * as DatabaseModule from "@/lib/db/database";
import type { Database } from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import { addEntries, createLink, entryTokenOf } from "@/test/folder-link-fixture";
import {
  liveEnv,
  liveWorld,
  setSiteUrl,
  startLiveSite,
  type LiveSite,
  type LiveWorld,
} from "@/test/live-site-fixture";
import { memberSeat, seat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import { inlineBackend } from "../share/blob-backend";
import { SHARE_RATE_LIMITS } from "../share/http";
import { createPostgresStore } from "../share/postgres-store";
import { forgetCheckedTickets, resolveTicket, ticketHash } from "./tickets";

/**
 * The mint routes, as the browser calls them: a member's (`withMember`, any member) and a
 * guest's (`asClient`: the link's gates, its password included, and reasons collapsed, D41).
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/share/server", async (importOriginal) => ({
  ...(await importOriginal<typeof ShareServerModule>()),
  shareServices: () =>
    Promise.resolve({ store: createPostgresStore(holder.db as Database), blobs: inlineBackend }),
}));

let site: LiveSite;
let world: LiveWorld;
let address = 0;

beforeAll(async () => {
  site = await startLiveSite();
});

afterAll(() => site.close());

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  for (const [name, value] of Object.entries(liveEnv(site))) vi.stubEnv(name, value ?? "");
  site.requests.length = 0;
  site.handle((_request, response) => response.end("<p>hi</p>"));
  world = await liveWorld(`${site.origin}/`);
  holder.db = world.db;
});

const memberPath = (projectId = "p1", workspaceId = world.owner.workspaceId) =>
  `/api/w/${workspaceId}/projects/${projectId}/live`;

/** A member's mint, from an address of its own (the limit is per address). */
function memberMint(cookie = world.owner.cookie, path = memberPath()) {
  address += 1;
  return call("POST", path, {
    cookie,
    body: {},
    headers: { "x-forwarded-for": `198.51.100.${address % 250}` },
  });
}

const params = (token: string) => ({ params: Promise.resolve({ token }) });

/** A guest's request to `/api/s/<token><path>`, from the app's own pages and its own address. */
interface GuestInit {
  cookie?: string;
  origin?: string;
  body?: string;
  /** The guest's address; a new one for each request when left out. */
  from?: string;
}

function guestRequest(path: string, init: GuestInit = {}) {
  address += 1;
  const url = "http://127.0.0.1:3100";
  return new Request(`${url}/api/s/${world.linked.token}${path}`, {
    method: "POST",
    body: init.body ?? "{}",
    headers: {
      host: "127.0.0.1:3100",
      origin: init.origin ?? url,
      "content-type": "application/json",
      "x-forwarded-for": init.from ?? `203.0.113.${address % 250}`,
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
  });
}

const guestMint = (init?: GuestInit, token = world.linked.token) =>
  guestLiveRoute.POST(guestRequest("/live", init), params(token));

/** Where a guest's new session's frame opens. */
async function guestSrc(): Promise<string> {
  const response = await guestMint();
  expect(response.status).toBe(200);
  return ((await response.json()) as { src: string }).src;
}

/** The ticket behind `src`, checked fresh: `valid`, `ended`, or null once it's gone. */
async function ticketOf(src: string) {
  const label = new URL(src).hostname.split(".")[0] ?? "";
  forgetCheckedTickets();
  const state = await resolveTicket(world.db, ticketHash(label), Date.now());
  return state?.kind ?? null;
}

async function setPassword(password: string) {
  const set = await call(
    "PUT",
    `/api/w/${world.owner.workspaceId}/projects/p1/share-link/password`,
    { cookie: world.owner.cookie, body: { password } },
  );
  expect(set.status).toBe(200);
}

/** The guest pass cookie `password` unlocks the link with. */
async function unlock(password: string): Promise<string> {
  const response = await unlockRoute.POST(
    guestRequest("/unlock", { body: JSON.stringify({ password }) }),
    params(world.linked.token),
  );
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

describe("POST /api/w/:workspaceId/projects/:projectId/live", () => {
  it("mints the owner a session on the project's ticket host", async () => {
    const response = await memberMint();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { src: string; expiresAt: number };
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "src"]);
    expect(body.src).toMatch(/^http:\/\/t[a-z2-7]{26}\.live\.localhost:3100\/$/);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("mints for a read-only member too", async () => {
    const reader = await memberSeat(world.db, world.owner.workspaceId, []);
    const response = await memberMint(reader.cookie);
    expect(response.status).toBe(200);
    expect(await response.json()).toHaveProperty("src");
  });

  it("tells a member why the site can't show live", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    expect(await (await memberMint()).json()).toEqual({ reason: "off" });
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
    site.handle((_request, response) => {
      response.writeHead(401);
      response.end();
    });
    expect(await (await memberMint()).json()).toEqual({ reason: "protected" });
  });

  it("knows no project of another workspace, or one that isn't there", async () => {
    const other = await seat(world.db, "other");
    expect((await memberMint(other.cookie, memberPath("p1"))).status).toBe(404);
    expect((await memberMint(world.owner.cookie, memberPath("nope"))).status).toBe(404);
    expect((await memberMint(world.owner.cookie, memberPath("bad id!"))).status).toBe(404);
  });

  it("needs a session", async () => {
    expect((await memberMint("")).status).toBe(401);
  });

  it("slows a member down past 30 a minute", async () => {
    const { limit } = SHARE_RATE_LIMITS.memberLive;
    expect(limit).toBe(30);
    const sameAddress = { "x-forwarded-for": "198.51.100.251" };
    for (let index = 0; index < limit; index += 1) {
      await call("POST", memberPath("nope"), { cookie: world.owner.cookie, headers: sameAddress });
    }
    const limited = await call("POST", memberPath(), {
      cookie: world.owner.cookie,
      headers: sameAddress,
    });
    expect(limited.status).toBe(429);
  });
});

describe("POST /api/s/:token/live", () => {
  it("mints a guest a session, and says nothing more", async () => {
    const response = await guestMint();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "src"]);
    const { rows } = await world.db.query("SELECT share_id FROM live_tickets");
    expect(rows).toEqual([{ share_id: world.linked.shareId }]);
  });

  it.each([
    ["protected", 401, "unavailable"],
    ["a page larger than the cap's", 0, "unavailable"],
    ["gone elsewhere", 302, "unavailable"],
  ])("tells a guest only 'unavailable' when the site is %s", async (_case, status, reason) => {
    site.handle((_request, response) => {
      if (status === 0) {
        response.writeHead(200, { "content-type": "text/html", "content-length": "999999999" });
      } else {
        response.writeHead(status, { location: "https://elsewhere.example/" });
      }
      response.end();
    });
    expect(await (await guestMint()).json()).toEqual({ reason });
  });

  it("tells a guest only 'unavailable' when live is off, and 'retry' when the site is down", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    expect(await (await guestMint()).json()).toEqual({ reason: "unavailable" });
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
    const down = await startLiveSite();
    await down.close();
    vi.stubEnv("SQUINT_LIVE_ALLOW_LOCAL", down.origin);
    await setSiteUrl(world, `${down.origin}/`);
    expect(await (await guestMint()).json()).toEqual({ reason: "retry" });
  });

  it("needs the link's guest pass when it has a password", async () => {
    await setPassword("correct horse battery");
    const locked = await guestMint();
    expect(locked.status).toBe(401);
    expect(await locked.json()).toEqual({ error: "password-required" });
    expect(site.requests).toHaveLength(0);
    const pass = await unlock("correct horse battery");
    const opened = await guestMint({ cookie: pass });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toHaveProperty("src");
  });

  it("mints through a folder link, a ticket held through that link", async () => {
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: world.linked.shareId }]);
    const response = await guestMint({}, entryTokenOf(link, world.linked.shareId));
    expect(response.status).toBe(200);
    expect(Object.keys((await response.json()) as object).sort()).toEqual(["expiresAt", "src"]);
    const { rows } = await world.db.query("SELECT share_id, folder_link_id FROM live_tickets");
    expect(rows).toEqual([{ share_id: world.linked.shareId, folder_link_id: link.id }]);
  });

  it("needs the folder link's guest pass when the folder link has a password", async () => {
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: world.linked.shareId }]);
    const set = await call(
      "PUT",
      `/api/w/${world.owner.workspaceId}/folders/f1/share-link/password`,
      { cookie: world.owner.cookie, body: { password: "correct horse battery" } },
    );
    expect(set.status).toBe(200);
    const locked = await guestMint({}, entryTokenOf(link, world.linked.shareId));
    expect(locked.status).toBe(401);
    expect(site.requests).toHaveLength(0);
  });

  it.each([
    ["the site is on a private address", { SQUINT_LIVE_ALLOW_LOCAL: "" }],
    ["there's no live domain", { SQUINT_LIVE_DOMAIN: "" }],
  ])("tells a guest only 'unavailable' when %s", async (_case, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(await (await guestMint()).json()).toEqual({ reason: "unavailable" });
  });

  it("ends a guest's ticket when the link is revoked", async () => {
    const src = await guestSrc();
    const revoked = await call(
      "DELETE",
      `/api/w/${world.owner.workspaceId}/projects/p1/share-link`,
      { cookie: world.owner.cookie },
    );
    expect(revoked.status).toBe(204);
    expect(await ticketOf(src)).toBeNull();
  });

  it("ends a guest's ticket while the workspace is paused (suspended), and opens it again after", async () => {
    const src = await guestSrc();
    await world.db.query("UPDATE workspaces SET suspended_at = now()");
    expect(await ticketOf(src)).toBe("ended");
    await world.db.query("UPDATE workspaces SET suspended_at = NULL");
    expect(await ticketOf(src)).toBe("valid");
  });

  it("ends a guest's ticket when the link gets a new password", async () => {
    const src = await guestSrc();
    await setPassword("correct horse battery");
    expect(await ticketOf(src)).toBe("ended");
  });

  it("keeps a guest's ticket while comments are paused: Browse still works", async () => {
    const src = await guestSrc();
    const paused = await call(
      "PUT",
      `/api/w/${world.owner.workspaceId}/projects/p1/share-link/pause`,
      {
        cookie: world.owner.cookie,
        body: { paused: true },
      },
    );
    expect(paused.status).toBe(200);
    expect(await ticketOf(src)).toBe("valid");
  });

  it("refuses a write from another site, a ticket host included", async () => {
    for (const origin of [
      "https://evil.example",
      `http://t${"a".repeat(26)}.live.localhost:3100`,
    ]) {
      const response = await guestMint({ origin });
      expect(response.status).toBe(403);
    }
    const { rows } = await world.db.query("SELECT 1 FROM live_tickets");
    expect(rows).toHaveLength(0);
  });

  it("knows no link by an unknown token", async () => {
    const response = await guestLiveRoute.POST(guestRequest("/live"), params("nope"));
    expect(response.status).toBe(404);
  });

  it("slows a guest down past 30 a minute", async () => {
    const { limit } = SHARE_RATE_LIMITS.clientLive;
    expect(limit).toBe(30);
    for (let index = 0; index < limit; index += 1) {
      await guestLiveRoute.POST(guestRequest("/live", { from: "203.0.113.251" }), params("nope"));
    }
    const limited = await guestMint({ from: "203.0.113.251" });
    expect(limited.status).toBe(429);
    const { rows } = await world.db.query("SELECT 1 FROM live_tickets");
    expect(rows).toHaveLength(0);
  });
});
