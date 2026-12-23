import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type { Database } from "@/lib/db/database";
import { LIVE } from "@/test/live-fixture";
import { LIVE_TEST_DOMAIN, liveWorld, type LiveWorld } from "@/test/live-site-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";

/**
 * A member's comment placed on the live site, through the comments route (D43, F5): taken
 * while live websites are on, with a live domain; refused with 422 `live-off` otherwise, so
 * the composer keeps the draft with its text to copy.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

let world: LiveWorld;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  vi.stubEnv("SQUINT_LIVE_DOMAIN", LIVE_TEST_DOMAIN);
  world = await liveWorld("https://example.com/");
  holder.db = world.db;
});

const PIN = { x: 30, y: 40, body: "Pro plan price", author: "Ana", status: "active" };

function post(body: Record<string, unknown>) {
  return call("POST", `/api/w/${world.owner.workspaceId}/projects/p1/comments`, {
    cookie: world.owner.cookie,
    body,
  });
}

async function saved(id: string) {
  const { rows } = await world.db.query<{ id: string }>("SELECT id FROM comments WHERE id = $1", [
    id,
  ]);
  return rows.length === 1;
}

const turnOff = () => world.db.query("UPDATE workspaces SET live_proxy_enabled = false");

describe("comments route: a pin on the live site (D43, F5)", () => {
  it("takes it while live websites are on", async () => {
    const response = await post({ id: "c1", ...PIN, live: LIVE });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: "c1", live: LIVE });
  });

  it("refuses it with 422 live-off once they're off, and saves nothing", async () => {
    await turnOff();
    const response = await post({ id: "c1", ...PIN, live: LIVE });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "live-off" });
    expect(await saved("c1")).toBe(false);
  });

  it("refuses it with no live domain to serve the site from", async () => {
    vi.stubEnv("SQUINT_LIVE_DOMAIN", "");
    const response = await post({ id: "c1", ...PIN, live: LIVE });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "live-off" });
  });

  it("still takes a comment on a snapshot or the frame with them off", async () => {
    await turnOff();
    expect((await post({ id: "c1", ...PIN })).status).toBe(201);
  });

  it("refuses an Undo's restore too: a hard delete leaves nothing to show it was there", async () => {
    await turnOff();
    const response = await post({ id: "c1", ...PIN, live: LIVE, restore: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "live-off" });
    expect(await saved("c1")).toBe(false);
  });
});
