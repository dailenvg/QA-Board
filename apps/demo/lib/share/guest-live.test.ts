import { beforeEach, describe, expect, it, vi } from "vitest";
import * as guestCommentsRoute from "@/app/api/s/[token]/comments/route";
import * as guestViewRoute from "@/app/api/s/[token]/route";
import type * as DatabaseModule from "@/lib/db/database";
import type { Database } from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import { addProject, linkProject, sharedState } from "@/test/folder-link-fixture";
import { LIVE } from "@/test/live-fixture";
import { liveEnv, liveWorld, type LiveWorld } from "@/test/live-site-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { CommentLive } from "../live/comment-live";
import type { Comment } from "../store/types";
import { inlineBackend } from "./blob-backend";
import { createPostgresStore } from "./postgres-store";
import { changeSchema } from "./schemas";
import {
  addClientComment,
  applyChanges,
  clientShare,
  clientView,
  createShare,
  linkTakesLive,
  ownerShare,
  pullChanges,
} from "./service";
import type { ClientView, PulledComment, ShareRecord } from "./types";

/**
 * Guests on the live site (M5 PR 6, D41): whether a link offers it, a guest's comment placed
 * there, and its place carried both ways between the link and the workspace (the owner's pull
 * and push), as members' are.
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

// The team's activity email isn't what these tests are about.
vi.mock("@/lib/notify/after-guest-write", () => ({ notifyAfterGuestWrite: () => {} }));

const APP = "http://127.0.0.1:3100";

let world: LiveWorld;
let address = 0;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  for (const [name, value] of Object.entries(liveEnv({ origin: "http://127.0.0.1:9" }))) {
    vi.stubEnv(name, value ?? "");
  }
  world = await liveWorld("https://acme.example/");
  holder.db = world.db;
});

const params = (token = world.linked.token) => ({ params: Promise.resolve({ token }) });

/** A guest's request to `/api/s/<token>`, from the app's own pages and an address of its own. */
function guestRequest(method: string, body?: BodyInit, token = world.linked.token) {
  address += 1;
  return new Request(`${APP}/api/s/${token}`, {
    method,
    body,
    headers: { host: "127.0.0.1:3100", origin: APP, "x-forwarded-for": `203.0.113.${address}` },
  });
}

async function guestView(): Promise<ClientView> {
  const response = await guestViewRoute.GET(guestRequest("GET"), params());
  expect(response.status).toBe(200);
  return (await response.json()) as ClientView;
}

/** A guest's comment, posted as the shared viewer posts it (multipart, no screenshot). */
function guestPost(comment: Record<string, unknown>) {
  const form = new FormData();
  form.set("comment", JSON.stringify(comment));
  return guestCommentsRoute.POST(guestRequest("POST", form), params());
}

const onLive = (id: string, live: CommentLive = LIVE) => ({
  id,
  x: live.anchor.viewportXPct,
  y: live.anchor.viewportYPct,
  body: "The plan card is cut off.",
  author: "Cleo",
  live,
});

/** A second project's link, whose copy on the link is a page project's. */
async function pagesLink() {
  await addProject(world, "p2");
  return linkProject(world, "p2", {
    ...sharedState("Pages"),
    project: {
      name: "Pages",
      source: {
        kind: "pages",
        origin: "image",
        fileName: "a.png",
        pages: [{ id: "pg1", name: "a.png" }],
      },
    },
  });
}

async function ownersShare(): Promise<ShareRecord> {
  const share = await ownerShare(
    world.services.store,
    world.linked.shareId,
    world.linked.ownerKey,
    Date.now(),
  );
  if (!share) throw new Error("no share");
  return share;
}

/** What the owner's browser pulls from the link: its clients' new comments. */
async function pulled(): Promise<PulledComment[]> {
  return (await pullChanges(world.services.store, await ownersShare(), 0)).comments;
}

const commentsPath = () => `/api/w/${world.owner.workspaceId}/projects/p1/comments`;

/** The owner's browser saving a pulled guest's comment in the workspace (`fromShare`). */
function copyToWorkspace(comment: PulledComment, extra: Record<string, unknown> = {}) {
  const { clientInfo: _info, edited: _edited, ...body } = comment;
  return call("POST", commentsPath(), {
    cookie: world.owner.cookie,
    body: { ...body, ...extra, fromShare: true },
  });
}

async function workspaceComment(id: string): Promise<Comment | undefined> {
  const response = await call("GET", commentsPath(), { cookie: world.owner.cookie });
  return ((await response.json()) as Comment[]).find((comment) => comment.id === id);
}

async function storedLive(id: string): Promise<unknown> {
  const { rows } = await world.db.query<{ live: unknown }>(
    "SELECT live FROM comments WHERE id = $1",
    [id],
  );
  return rows[0]?.live;
}

describe("whether a link offers its guests the live site (F8)", () => {
  it("does with live websites on and a live domain to serve them from", async () => {
    expect((await guestView()).live).toBe(true);
  });

  it("doesn't with live websites off", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    expect((await guestView()).live).toBe(false);
  });

  it("doesn't with no live domain, live websites on or not", async () => {
    vi.stubEnv("SQUINT_LIVE_DOMAIN", "");
    expect((await guestView()).live).toBe(false);
  });

  it("doesn't on a page project's link, or an anonymous one", async () => {
    const pages = await pagesLink();
    const { store } = world.services;
    const pagesShare = await clientShare(store, pages.token, Date.now());
    expect(pagesShare && (await linkTakesLive(store, pagesShare))).toBe(false);
    const anonymous = await createShare(world.services, sharedState("Alone"), Date.now());
    const alone = await clientShare(store, anonymous.token, Date.now());
    if (!alone) throw new Error("no share");
    expect((await clientView(store, alone, anonymous.token)).live).toBe(false);
  });
});

describe("a guest's comment on the live site", () => {
  it("is taken while the link offers the live site, with its place", async () => {
    const response = await guestPost(onLive("g-live"));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ live: LIVE });
    const [comment] = (await guestView()).comments.filter((entry) => entry.id === "g-live");
    expect(comment?.live).toEqual(LIVE);
  });

  it("is refused 422 live-off with live websites off or no live domain, and nothing is kept", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    const off = await guestPost(onLive("g-off"));
    expect(off.status).toBe(422);
    expect(await off.json()).toEqual({ error: "live-off" });
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
    vi.stubEnv("SQUINT_LIVE_DOMAIN", "");
    expect((await guestPost(onLive("g-off"))).status).toBe(422);
    expect((await pulled()).map((comment) => comment.id)).not.toContain("g-off");
  });

  it("is refused live-off on a page project's link", async () => {
    const pages = await pagesLink();
    const share = await clientShare(world.services.store, pages.token, Date.now());
    if (!share) throw new Error("no share");
    const added = await addClientComment(
      world.services,
      share,
      onLive("g-pages"),
      null,
      Date.now(),
    );
    expect(added).toEqual({ ok: false, status: 422, error: "live-off" });
  });

  it("is refused beside a snapshot, or off the site's own origin", async () => {
    expect((await guestPost({ ...onLive("g-snap"), snapshotId: "snap-1" })).status).toBe(400);
    const offSite = { ...LIVE, route: "//evil.example/" };
    expect((await guestPost(onLive("g-evil", offSite))).status).toBe(400);
  });

  it("still takes one on the frame or a snapshot with live websites off", async () => {
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    const { live: _live, ...onFrame } = onLive("g-frame");
    expect((await guestPost(onFrame)).status).toBe(201);
  });
});

describe("a guest's live comment, copied into the workspace", () => {
  it("keeps its place: the member's viewer pins it to its element", async () => {
    expect((await guestPost(onLive("g-live"))).status).toBe(201);
    const [comment] = await pulled();
    expect(comment?.live).toEqual(LIVE);
    if (!comment) throw new Error("nothing pulled");
    expect((await copyToWorkspace(comment)).status).toBe(201);
    expect(await storedLive("g-live")).toEqual(LIVE);
    expect(await workspaceComment("g-live")).toMatchObject({
      fromClient: true,
      live: LIVE,
      x: LIVE.anchor.viewportXPct,
      y: LIVE.anchor.viewportYPct,
    });
  });

  it("takes its place from the link, never from the owner's browser", async () => {
    expect((await guestPost(onLive("g-live"))).status).toBe(201);
    const [comment] = await pulled();
    if (!comment) throw new Error("nothing pulled");
    const elsewhere = { ...LIVE, route: "/somewhere-else" };
    expect((await copyToWorkspace({ ...comment, live: elsewhere })).status).toBe(201);
    expect(await storedLive("g-live")).toEqual(LIVE);
  });

  it("is copied even once live websites are off: placed comments are kept (W52)", async () => {
    expect((await guestPost(onLive("g-live"))).status).toBe(201);
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    const [comment] = await pulled();
    if (!comment) throw new Error("nothing pulled");
    expect((await copyToWorkspace(comment)).status).toBe(201);
    expect(await storedLive("g-live")).toEqual(LIVE);
  });

  it("is refused when the owner's browser names a snapshot for it", async () => {
    expect((await guestPost(onLive("g-live"))).status).toBe(201);
    const [comment] = await pulled();
    if (!comment) throw new Error("nothing pulled");
    const { live: _live, ...withoutLive } = comment;
    const copied = await copyToWorkspace(withoutLive, { snapshotId: "snap-1" });
    expect(copied.status).toBe(422);
    expect(await workspaceComment("g-live")).toBeUndefined();
  });

  it("accepts a comment the link kept before guests could place one (no live)", async () => {
    const item = {
      id: "g-old",
      x: 1,
      y: 2,
      body: "From before",
      author: "Cleo",
      status: "active" as const,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await world.services.store.insertComment(world.linked.shareId, item, "client");
    const [comment] = await pulled();
    expect(comment).not.toHaveProperty("live");
    if (!comment) throw new Error("nothing pulled");
    expect((await copyToWorkspace(comment)).status).toBe(201);
    expect(await storedLive("g-old")).toBeNull();
    expect(await workspaceComment("g-old")).not.toHaveProperty("live");
  });
});

describe("a member's live comment, pushed to the link", () => {
  const pushed = (live?: CommentLive) => ({
    id: "m-live",
    x: 30,
    y: 40,
    body: "Pushed from the workspace.",
    author: "Olga",
    status: "active",
    createdAt: 5,
    updatedAt: 5,
    ...(live ? { live } : {}),
  });

  it("reaches the guest with its place", async () => {
    const change = changeSchema.parse({ comments: [pushed(LIVE)], cursor: 0 });
    expect((await applyChanges(world.services, await ownersShare(), change, Date.now())).ok).toBe(
      true,
    );
    const [comment] = (await guestView()).comments.filter((entry) => entry.id === "m-live");
    expect(comment?.live).toEqual(LIVE);
  });

  it("is taken without one, as a push from before live websites", async () => {
    const change = changeSchema.parse({ comments: [pushed()], cursor: 0 });
    expect((await applyChanges(world.services, await ownersShare(), change, Date.now())).ok).toBe(
      true,
    );
    const [comment] = (await guestView()).comments.filter((entry) => entry.id === "m-live");
    expect(comment).not.toHaveProperty("live");
  });
});
