import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import { STATE } from "@/test/share-fixture";
import {
  addFolder,
  memberSeat,
  NOW,
  PAGES_PROJECT,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { toShareState } from "../share-client/share-state";
import { diffState } from "../share-client/diff";
import { inlineBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import { changeSchema } from "../share/schemas";
import type { ShareServices } from "../share/server";
import { applyChanges, createShare, shareManifest } from "../share/service";
import type { ShareChange } from "../share/types";
import type { Comment, Project } from "../store/types";
import { createProject } from "./projects";
import { attachShare } from "./share-links";

/**
 * Moving a pin (D41-D45) through the comment route: who may, which comments can, the patch's
 * shape, the crop's `pin` on the first move, the audit entry, and the moved pin on the link.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

let db: Database;
let owner: Seat;
let ben: Seat;
let stranger: Seat;
let services: ShareServices;
let shareId: string;

const CROP = { blobKey: "crop:bens", rect: { x: 0, y: 0, width: 800, height: 600 } };

const path = (rest = "", project = "p1") =>
  `/api/w/${owner.workspaceId}/projects/${project}/comments${rest}`;
const post = (who: Seat, id: string, extra: Record<string, unknown> = {}, project = "p1") =>
  call("POST", path("", project), {
    cookie: who.cookie,
    body: { id, x: 10, y: 20, body: "Hi", author: "Someone", ...extra },
  });
const patch = (who: Seat, id: string, body: unknown, project = "p1") =>
  call("PATCH", path(`/${id}`, project), { cookie: who.cookie, body });
const move = (who: Seat, id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  patch(who, id, { position: { x, y }, ...extra });

async function row(id: string) {
  const { rows } = await db.query<{
    x: number;
    y: number;
    edited_at: Date | null;
    updated_at: Date;
    crop: Comment["crop"] | null;
  }>("SELECT x, y, edited_at, updated_at, crop FROM comments WHERE id = $1", [id]);
  return rows[0];
}

async function moves() {
  const { rows } = await db.query<{
    actor_user_id: string;
    workspace_id: string;
    target_type: string;
    target_id: string;
    meta: unknown;
  }>(
    `SELECT actor_user_id, workspace_id, target_type, target_id, meta FROM audit_log
     WHERE action = 'comment.moved' ORDER BY at, id`,
  );
  return rows;
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  let a: Seat;
  let b: Seat;
  ({ db, a, b } = await twoWorkspaces());
  owner = a;
  stranger = b;
  holder.db = db;
  ben = await memberSeat(db, owner.workspaceId, undefined, "Ben Ito");
  await addFolder(db, owner.workspaceId);
  await createProject(db, owner.workspaceId, PAGES_PROJECT("p1"), NOW);
  await createProject(db, owner.workspaceId, URL_PROJECT("site"), NOW);
  const store = createPostgresStore(db);
  services = { store, blobs: inlineBackend };
  const created = await createShare(services, { ...STATE, comments: [] }, NOW);
  shareId = created.shareId;
  const { token, ownerKey } = created;
  await db.transaction((tx) =>
    attachShare(tx, owner.workspaceId, "p1", { shareId, token, ownerKey }, NOW, TEST_AUTH_SECRET),
  );
  const guest = {
    id: "guest-1",
    x: 30,
    y: 40,
    body: "From the client",
    author: "Cleo",
    status: "active" as const,
    createdAt: NOW,
    updatedAt: NOW,
    pageId: "page-1",
    crop: { rect: CROP.rect },
  };
  await store.insertComment(shareId, guest, "client");
  const pulled = { fromShare: true, pageId: "page-1", crop: { ...CROP, blobKey: "crop:guest-1" } };
  expect((await post(owner, "guest-1", pulled)).status).toBe(201);
  expect((await post(ben, "bens", { pageId: "page-1", crop: CROP })).status).toBe(201);
  expect((await post(owner, "owners", { pageId: "page-1" })).status).toBe(201);
});

describe("who moves a pin (D41)", () => {
  it("lets its team author move it, without marking it edited, and says where it is now", async () => {
    const before = await row("bens");
    const moved = await move(ben, "bens", 40, 55.5);
    expect(moved.status).toBe(200);
    const comment = (await moved.json()) as Comment;
    expect(comment).toMatchObject({ id: "bens", x: 40, y: 55.5, mine: true });
    expect(comment).not.toHaveProperty("editedAt");
    const after = await row("bens");
    expect(after).toMatchObject({ x: 40, y: 55.5, edited_at: null });
    expect(after?.updated_at.getTime()).toBeGreaterThan(before?.updated_at.getTime() ?? 0);
  });

  it("lets the owner move anyone's, a client's included", async () => {
    expect((await move(owner, "bens", 5, 6)).status).toBe(200);
    expect((await move(owner, "guest-1", 70, 80)).status).toBe(200);
    expect(await row("guest-1")).toMatchObject({ x: 70, y: 80 });
  });

  it("answers 404 to another member, on someone else's or a client's, and changes nothing", async () => {
    expect((await move(ben, "owners", 50, 50)).status).toBe(404);
    expect((await move(ben, "guest-1", 50, 50)).status).toBe(404);
    expect((await move(stranger, "bens", 50, 50)).status).toBe(404);
    expect(await row("owners")).toMatchObject({ x: 10, y: 20 });
    expect(await row("guest-1")).toMatchObject({ x: 30, y: 40 });
    expect(await row("bens")).toMatchObject({ x: 10, y: 20 });
    expect(await moves()).toEqual([]);
  });
});

describe("which pins move (D42)", () => {
  it("answers 404 for a website comment from before snapshots, and leaves it", async () => {
    expect((await post(owner, "framed", {}, "site")).status).toBe(201);
    const moved = await patch(owner, "framed", { position: { x: 50, y: 50 } }, "site");
    expect(moved.status).toBe(404);
    const { rows } = await db.query("SELECT x, y FROM comments WHERE id = 'framed'");
    expect(rows).toEqual([{ x: 10, y: 20 }]);
    expect(await moves()).toEqual([]);
  });

  it("moves a resolved pin too", async () => {
    expect((await patch(ben, "bens", { status: "resolved" })).status).toBe(200);
    expect((await move(ben, "bens", 1, 2)).status).toBe(200);
  });
});

describe("the move's patch", () => {
  it("takes a position with or without where the pin was", async () => {
    expect((await move(ben, "bens", 0, 100)).status).toBe(200);
    expect((await move(ben, "bens", 3, 4, { cropPin: { x: 0, y: 1200 } })).status).toBe(200);
  });

  it.each([
    ["the old place alone", { cropPin: { x: 1, y: 2 } }],
    ["with new words", { position: { x: 1, y: 2 }, body: "Moved" }],
    ["with a status", { position: { x: 1, y: 2 }, status: "resolved" }],
    ["with a priority", { position: { x: 1, y: 2 }, priority: "must" }],
    ["with who sees it", { position: { x: 1, y: 2 }, teamOnly: true }],
    ["with a crop", { position: { x: 1, y: 2 }, crop: CROP }],
    ["off its surface", { position: { x: 101, y: 2 } }],
    ["with a negative old place", { position: { x: 1, y: 2 }, cropPin: { x: -1, y: 2 } }],
  ])("refuses %s (400)", async (_name, body) => {
    expect((await patch(ben, "bens", body)).status).toBe(400);
    expect(await row("bens")).toMatchObject({ x: 10, y: 20 });
  });
});

describe("the crop's marker (D43)", () => {
  it("records where the pin was on the first move only, and never re-crops", async () => {
    await move(ben, "bens", 40, 50, { cropPin: { x: 144, y: 600 } });
    expect((await row("bens"))?.crop).toEqual({ ...CROP, pin: { x: 144, y: 600 } });
    await move(ben, "bens", 60, 70, { cropPin: { x: 576, y: 1500 } });
    expect((await row("bens"))?.crop).toEqual({ ...CROP, pin: { x: 144, y: 600 } });
  });

  it("leaves a crop without one when the move doesn't say where it was, and none where there's no crop", async () => {
    await move(ben, "bens", 40, 50);
    expect((await row("bens"))?.crop).toEqual(CROP);
    await move(owner, "owners", 40, 50, { cropPin: { x: 1, y: 2 } });
    expect((await row("owners"))?.crop).toBeNull();
  });
});

describe("the audit entry (D44)", () => {
  it("records each move with where it was and where it went, the comment and the project", async () => {
    await move(ben, "bens", 40, 50);
    await move(owner, "bens", 41.25, 50);
    expect(await moves()).toEqual([
      {
        actor_user_id: ben.userId,
        workspace_id: owner.workspaceId,
        target_type: "project",
        target_id: "p1",
        meta: {
          fields: ["position"],
          comment: "bens",
          from: { x: 10, y: 20 },
          to: { x: 40, y: 50 },
        },
      },
      {
        actor_user_id: owner.userId,
        workspace_id: owner.workspaceId,
        target_type: "project",
        target_id: "p1",
        meta: {
          fields: ["position"],
          comment: "bens",
          from: { x: 40, y: 50 },
          to: { x: 41.25, y: 50 },
        },
      },
    ]);
  });
});

describe("a moved pin on the review link (D45)", () => {
  const project: Project = {
    id: "p1",
    folderId: "f1",
    name: "Pages p1",
    source: PAGES_PROJECT("p1").source,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const push = (comments: ShareChange["comments"]): ShareChange => ({
    snapshots: [],
    comments,
    replies: [],
    deleteSnapshots: [],
    deleteComments: [],
    deleteReplies: [],
    cursor: 0,
  });

  /** The workspace's comments as the owner's browser has them, after a reload. */
  async function workspaceComments(): Promise<Comment[]> {
    const listed = await call("GET", path(), { cookie: owner.cookie });
    const comments = (await listed.json()) as Comment[];
    return comments.map((comment) => ({ ...comment, projectId: "p1" }));
  }

  /** Pushes what the owner's browser would (through the push's own schema), and reads the link. */
  async function pushAndRead() {
    const state = toShareState(project, await workspaceComments(), [], []);
    const share = await services.store.byId(shareId);
    if (!share) throw new Error("no share");
    const manifest = await shareManifest(services.store, share);
    const sent = changeSchema.parse(push(diffState(state, manifest).comments));
    expect(await applyChanges(services, share, sent, NOW)).toMatchObject({ ok: true });
    const rows = await services.store.comments(shareId);
    return { state, share, rows };
  }

  it("reaches the link with its crop's marker, a team comment and a client's alike", async () => {
    await move(ben, "bens", 40, 50, { cropPin: { x: 144, y: 600 } });
    await move(owner, "guest-1", 70, 80, { cropPin: { x: 432, y: 1200 } });
    const { state, rows } = await pushAndRead();
    expect(state.comments.find((comment) => comment.id === "bens")?.crop).toEqual({
      rect: CROP.rect,
      pin: { x: 144, y: 600 },
    });
    const byId = new Map(rows.map((entry) => [entry.item.id, entry]));
    expect(byId.get("bens")?.item).toMatchObject({
      x: 40,
      y: 50,
      crop: { rect: CROP.rect, pin: { x: 144, y: 600 } },
    });
    // The client's row takes the place and the marker; its words, name and region stay theirs.
    expect(byId.get("guest-1")).toMatchObject({
      origin: "client",
      item: {
        x: 70,
        y: 80,
        body: "From the client",
        author: "Cleo",
        crop: { rect: CROP.rect, pin: { x: 432, y: 1200 } },
      },
    });
  });

  it("settles: the next push finds nothing left to send", async () => {
    await move(owner, "guest-1", 70, 80, { cropPin: { x: 432, y: 1200 } });
    await move(ben, "bens", 40, 50, { cropPin: { x: 144, y: 600 } });
    const { state, share } = await pushAndRead();
    const manifest = await shareManifest(services.store, share);
    expect(diffState(state, manifest).comments).toEqual([]);
  });
});
