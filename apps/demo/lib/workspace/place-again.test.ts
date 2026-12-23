import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type { Database } from "@/lib/db/database";
import type { CommentLive } from "@/lib/live/comment-live";
import type { Comment } from "@/lib/store/types";
import { LIVE } from "@/test/live-fixture";
import { addProject } from "@/test/folder-link-fixture";
import { LIVE_TEST_DOMAIN, liveWorld, type LiveWorld } from "@/test/live-site-fixture";
import { memberSeat, TEST_AUTH_SECRET, type Seat } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";

/**
 * Placing a live pin again (W47b, D18) through the comment route: who may (as for a move),
 * which comments can (only those on the live site), the new place checked as a new live
 * comment's is, live websites on (422 `live-off`), and what stays: the crop, the words, the
 * status, the id. Audited as a move.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

let world: LiveWorld;
let ben: Seat;
let cleo: Seat;

const CROP = { blobKey: "crop:bens", rect: { x: 0, y: 0, width: 768, height: 1024 } };

/** Where the pin goes: another element, on another breakpoint's viewport. */
const AGAIN: CommentLive = {
  route: "/pricing",
  anchor: {
    selector: "#plans > li:nth-child(3)",
    xPct: 50,
    yPct: 50,
    viewportXPct: 62.5,
    viewportYPct: 18,
    label: "Team plan",
  },
  viewport: { width: 1440, height: 900 },
  breakpoint: "desktop",
};

const path = (rest = "") => `/api/w/${world.owner.workspaceId}/projects/p1/comments${rest}`;
const post = (who: Seat, id: string, extra: Record<string, unknown> = {}) =>
  call("POST", path(), {
    cookie: who.cookie,
    body: { id, x: 30, y: 40, body: "Pro plan price", author: "Someone", ...extra },
  });
const patch = (who: Seat, id: string, body: unknown) =>
  call("PATCH", path(`/${id}`), { cookie: who.cookie, body });
const placeAgain = (who: Seat, id: string, live: unknown = AGAIN) => patch(who, id, { live });

async function row(id: string) {
  const { rows } = await world.db.query<{
    x: number;
    y: number;
    live: CommentLive | null;
    crop: Comment["crop"] | null;
    status: string;
    body: string;
    edited_at: Date | null;
  }>("SELECT x, y, live, crop, status, body, edited_at FROM comments WHERE id = $1", [id]);
  return rows[0];
}

async function moves() {
  const { rows } = await world.db.query<{ actor_user_id: string; meta: unknown }>(
    "SELECT actor_user_id, meta FROM audit_log WHERE action = 'comment.moved' ORDER BY at, id",
  );
  return rows;
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  vi.stubEnv("SQUINT_LIVE_DOMAIN", LIVE_TEST_DOMAIN);
  world = await liveWorld("https://example.com/");
  holder.db = world.db;
  ben = await memberSeat(world.db, world.owner.workspaceId, undefined, "Ben Ito");
  cleo = await memberSeat(world.db, world.owner.workspaceId, undefined, "Cleo Park");
  expect((await post(ben, "bens", { live: LIVE, crop: CROP })).status).toBe(201);
  expect((await post(world.owner, "owners", { live: LIVE })).status).toBe(201);
  expect((await post(ben, "on-page", {})).status).toBe(201);
});

describe("who places a live pin again (D18)", () => {
  it("lets its team author, and says where it is now", async () => {
    const response = await placeAgain(ben, "bens");
    expect(response.status).toBe(200);
    const comment = (await response.json()) as Comment;
    expect(comment).toMatchObject({ id: "bens", x: 62.5, y: 18, live: AGAIN, mine: true });
    expect(comment).not.toHaveProperty("editedAt");
  });

  it("lets the owner place anyone's", async () => {
    expect((await placeAgain(world.owner, "bens")).status).toBe(200);
    expect((await row("bens"))?.live).toEqual(AGAIN);
  });

  it("answers 404 to another member, and changes nothing", async () => {
    expect((await placeAgain(cleo, "bens")).status).toBe(404);
    expect((await placeAgain(ben, "owners")).status).toBe(404);
    expect((await row("bens"))?.live).toEqual(LIVE);
    expect((await row("owners"))?.live).toEqual(LIVE);
    expect(await moves()).toEqual([]);
  });
});

describe("which comments are placed again", () => {
  it("answers 404 for a comment that isn't on the live site, and leaves it", async () => {
    expect((await placeAgain(ben, "on-page")).status).toBe(404);
    expect(await row("on-page")).toMatchObject({ x: 30, y: 40, live: null });
  });

  it("answers 404 for a comment asked for under another project, and leaves it", async () => {
    await addProject(world, "p2");
    const other = `/api/w/${world.owner.workspaceId}/projects/p2/comments/bens`;
    const response = await call("PATCH", other, { cookie: ben.cookie, body: { live: AGAIN } });
    expect(response.status).toBe(404);
    expect((await row("bens"))?.live).toEqual(LIVE);
    expect(await moves()).toEqual([]);
  });

  it("answers 404 once its project is deleted, and leaves it", async () => {
    const project = `/api/w/${world.owner.workspaceId}/projects/p1`;
    expect((await call("DELETE", project, { cookie: world.owner.cookie })).status).toBe(204);
    expect((await placeAgain(world.owner, "owners")).status).toBe(404);
    expect((await row("owners"))?.live).toEqual(LIVE);
    expect(await moves()).toEqual([]);
  });

  it("answers 404 for a comment that isn't there", async () => {
    expect((await placeAgain(ben, "nobody")).status).toBe(404);
  });
});

describe("what stays (D18)", () => {
  it("keeps its crop, words and status, without marking it edited, and audits it as a move", async () => {
    expect((await patch(ben, "bens", { status: "resolved" })).status).toBe(200);
    expect((await placeAgain(ben, "bens")).status).toBe(200);
    expect(await row("bens")).toMatchObject({
      x: 62.5,
      y: 18,
      live: AGAIN,
      crop: CROP,
      status: "resolved",
      body: "Pro plan price",
      edited_at: null,
    });
    expect(await moves()).toEqual([
      {
        actor_user_id: ben.userId,
        meta: {
          fields: ["position"],
          comment: "bens",
          from: { x: 30, y: 40 },
          to: { x: 62.5, y: 18 },
        },
      },
    ]);
  });
});

describe("the new place, checked as a new live comment's", () => {
  const anchor = AGAIN.anchor;
  it.each([
    ["a NUL in its selector", { ...AGAIN, anchor: { ...anchor, selector: "#a\u0000b" } }],
    ["a lone surrogate in its selector", { ...AGAIN, anchor: { ...anchor, selector: "#a\ud800" } }],
    ["a route off the site", { ...AGAIN, route: "//evil.example/x" }],
    ["a spot off the viewport", { ...AGAIN, anchor: { ...anchor, viewportXPct: 101 } }],
    ["no breakpoint", { ...AGAIN, breakpoint: "watch" }],
    ["a tiny viewport", { ...AGAIN, viewport: { width: 10, height: 900 } }],
  ])("refuses %s (400)", async (_name, live) => {
    expect((await placeAgain(ben, "bens", live)).status).toBe(400);
    expect((await row("bens"))?.live).toEqual(LIVE);
  });

  it.each([
    ["new words", { live: AGAIN, body: "Moved" }],
    ["a move", { live: AGAIN, position: { x: 1, y: 2 } }],
    ["a status", { live: AGAIN, status: "resolved" }],
  ])("refuses it with %s (400)", async (_name, body) => {
    expect((await patch(ben, "bens", body)).status).toBe(400);
  });

  it("keeps a readable label, cleaned", async () => {
    const live = { ...AGAIN, anchor: { ...anchor, label: "  Team‮ plan \u0007 " } };
    expect((await placeAgain(ben, "bens", live)).status).toBe(200);
    expect((await row("bens"))?.live?.anchor.label).toBe("Team plan");
  });
});

describe("with live websites off (D43, F5)", () => {
  it("refuses it with 422 live-off, and changes nothing", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    const response = await placeAgain(ben, "bens");
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "live-off" });
    expect((await row("bens"))?.live).toEqual(LIVE);
  });

  it("refuses it with no live domain to serve the site from", async () => {
    vi.stubEnv("SQUINT_LIVE_DOMAIN", "");
    expect((await placeAgain(ben, "bens")).status).toBe(422);
  });
});
