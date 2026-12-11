import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import { JPEG, PNG } from "@/test/share-fixture";
import { connectedWorkspace } from "@/test/workspace-client";
import type { Database } from "../db/database";
import { SHARE_LIMITS } from "../share/limits";
import type { SharedReply, ShareState } from "../share/types";
import type { Project, ProjectShare } from "../store/types";
import { isScreenshotPending } from "@/components/viewer/screenshot-pending";
import { listComments } from "../workspace/comments";
import { listReplies } from "../workspace/replies";
import { createProject } from "../workspace/projects";

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

const SITE = "https://acme.example/";
const STATE: ShareState = {
  // As the owner's browser pushes project p1 (see `SITE_PROJECT`).
  project: { name: "Acme", source: { kind: "url", url: SITE }, createdAt: 0 },
  snapshots: Array.from({ length: 5 }, (_, index) => ({
    id: `s${index}`,
    width: 1280,
    height: 3000,
    createdAt: index,
    sourceUrl: SITE,
  })),
  comments: [],
  replies: [],
};

/** An 8 MB JPEG: five of them fill a share's 40 MB. */
function fullSizeSnapshot(): Blob {
  const bytes = new Uint8Array(SHARE_LIMITS.blobBytes.snapshot);
  bytes.set(JPEG);
  return new Blob([bytes]);
}

function commentForm(id: string, withCrop: boolean, extra: { pageId?: string } = {}): FormData {
  const form = new FormData();
  const crop = withCrop ? { crop: { rect: { x: 0, y: 0, width: 10, height: 10 } } } : {};
  form.set(
    "comment",
    JSON.stringify({ id, x: 5, y: 5, body: "From the client", author: "Cleo", ...crop, ...extra }),
  );
  if (withCrop) form.set("crop", new Blob([PNG], { type: "image/png" }), "crop.png");
  return form;
}

let failCrops = false;
/** One request held until `gate` opens (a slow save), then sent on as it was. */
let held: { matches: (request: Request) => boolean; gate: Promise<void> } | null = null;
/** Every request sent, with its method, path and body size. */
const sent: Array<{ method: string; path: string; bytes: Promise<number> }> = [];

/** The share's own requests of `method` (not the workspace's), with their body sizes. */
const shareRequests = (method: string) =>
  Promise.all(
    sent
      .filter((request) => request.method === method && request.path.startsWith("/api/shares/"))
      .map(async (request) => ({ ...request, bytes: await request.bytes })),
  );

beforeEach(() => {
  failCrops = false;
  held = null;
  sent.length = 0;
  (globalThis as { squintShares?: unknown }).squintShares = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Records every request, and fails client crops while `failCrops` is set. */
function intercept(request: Request): Promise<Response> | null {
  const { pathname } = new URL(request.url);
  const bytes = request
    .clone()
    .arrayBuffer()
    .then((body) => body.byteLength);
  sent.push({ method: request.method, path: pathname, bytes });
  if (held?.matches(request)) {
    const { gate } = held;
    held = null;
    return gate.then(async () =>
      fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: await request.text(),
      }),
    );
  }
  const crop = request.method === "GET" && pathname.includes("/blobs/crop");
  return failCrops && crop && pathname.startsWith("/api/shares/")
    ? Promise.resolve(new Response(null, { status: 503 }))
    : null;
}

/**
 * The owner's workspace with `project` in folder f1, signed in, its store
 * connected; then a share of it, made and attached as the Share button does.
 */
async function sharedWorkspace(project: Project, state: ShareState) {
  const workspace = await connectedWorkspace(holder, {
    setUp: async (db, workspaceId) => {
      const { id, name, source, createdAt } = project;
      const created = await createProject(
        db,
        workspaceId,
        { id, folderId: "f1", name, source, createdAt },
        1,
      );
      if (!created.ok) throw new Error(created.reason);
    },
    intercept: () => intercept,
  });
  const { ownerApi } = await import("./api");
  const created = await ownerApi.create(state);
  if (!created.ok) throw new Error(`create failed: ${created.error}`);
  const { shareId, token, ownerKey } = created.value;
  const share: ProjectShare = {
    id: shareId,
    token,
    ownerKey,
    createdAt: 0,
    cursor: 0,
    reviewWindowHours: null,
    reviewEndsAt: null,
  };
  const attached = await workspace.actions.shareProject(project.id, share);
  if (!attached.ok) throw new Error(attached.error);
  const sync = await import("./owner-sync");
  return { ...workspace, ownerApi, share, created: created.value, sync };
}

const SITE_PROJECT: Project = {
  id: "p1",
  folderId: "f1",
  name: "Acme",
  source: { kind: "url", url: SITE },
  createdAt: 0,
  updatedAt: 0,
};

describe("Qanto's scenario: a full share and a client crop", () => {
  it("refuses the crop for real, lets later comments through, and the owner's pull never stalls", async () => {
    const { share, ownerApi, sync, data, db, owner, store } = await sharedWorkspace(
      SITE_PROJECT,
      STATE,
    );
    for (const snapshot of STATE.snapshots) {
      expect((await ownerApi.upload(share, `snapshot:${snapshot.id}`, fullSizeSnapshot())).ok).toBe(
        true,
      );
    }

    // The share is at 40 MB: a comment with a crop is refused, and a retry gets the same answer.
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    for (const attempt of [1, 2]) {
      const refused = await client.addComment(commentForm("k-crop", true));
      expect({ attempt, refused }).toMatchObject({
        attempt,
        refused: { ok: false, status: 413, error: "share-full" },
      });
    }
    // Nothing was half-saved: a later comment (no crop) goes through.
    expect((await client.addComment(commentForm("k-plain", false))).ok).toBe(true);

    // A row whose crop can never be read (as older builds could leave behind).
    const { shareServices } = await import("../share/server");
    const services = await shareServices();
    await services.store.insertComment(
      share.id,
      {
        id: "k-orphan",
        x: 1,
        y: 1,
        body: "Orphan",
        author: "Cleo",
        status: "active",
        createdAt: 9,
        updatedAt: 9,
        crop: { rect: { x: 0, y: 0, width: 5, height: 5 } },
      },
      "client",
    );

    // A temporary failure on the crop holds the cursor (and says so); the rest merges.
    failCrops = true;
    await sync.pullNow("p1");
    expect(data().comments.map((c) => c.id)).toEqual(["k-plain"]);
    expect(data().projects[0]?.share?.cursor).toBe(0);
    expect(sync.syncStatus("p1").pullHeld).toBe(true);
    expect(sync.syncStatus("p1").pulledAt).toBeNull();

    // The image is gone for good (404): the comment merges without it and the cursor moves on.
    failCrops = false;
    await sync.pullNow("p1");
    const merged = data().comments;
    expect(merged.map((c) => c.id).sort()).toEqual(["k-orphan", "k-plain"]);
    expect(merged.find((c) => c.id === "k-orphan")).not.toHaveProperty("crop");
    expect(data().projects[0]?.share?.cursor).toBeGreaterThan(0);
    expect(sync.syncStatus("p1").pullHeld).toBe(false);
    expect(sync.syncStatus("p1").pulledAt).not.toBeNull();

    // Saved to the workspace, so any of its browsers sees them.
    await store.whenSaved();
    const saved = await listComments(db, owner.workspaceId, "p1");
    expect(saved.map((c) => c.id).sort()).toEqual(["k-orphan", "k-plain"]);
    // Saved as guests' comments: without an author account.
    const { rows } = await db.query("SELECT 1 FROM comments WHERE author_user_id IS NOT NULL");
    expect(rows).toEqual([]);
  }, 60_000);
});

describe("guests' reactions in the owner's pull (§3.3)", () => {
  it("land on the comment pulled with them, under the guest's name, and the mirror saves them", async () => {
    const { share, sync, data, db, owner, store } = await sharedWorkspace(SITE_PROJECT, {
      ...STATE,
      snapshots: [],
    });
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    expect((await client.addComment(commentForm("k-1", false))).ok).toBe(true);
    const put = await client.setReaction({ commentId: "k-1" }, "love", true, "Cleo");
    expect(put.ok && put.value?.reactions.love).toMatchObject({ count: 1, mine: true });

    await sync.pullNow("p1");
    const love = data().comments.find((comment) => comment.id === "k-1")?.reactions?.love;
    expect(love).toMatchObject({ count: 1, mine: false, actors: [{ name: "Cleo" }] });
    expect(love?.actors[0]).not.toHaveProperty("team");

    // The cursor PATCH that ends the merge runs the server's mirror: the workspace has it.
    await store.whenSaved();
    const { rows } = await db.query<{ reaction: string; actor_name: string; origin: string }>(
      `SELECT reaction.reaction, reaction.actor_name, reaction.origin
       FROM comment_reactions AS reaction JOIN projects ON projects.id = reaction.project_id
       WHERE projects.workspace_id = $1`,
      [owner.workspaceId],
    );
    expect(rows).toEqual([{ reaction: "love", actor_name: "Cleo", origin: "client" }]);
  }, 60_000);
});

describe("what a push and a pull each record", () => {
  it("a push sets checkedAt and leaves pulledAt unset; a pull sets both", async () => {
    const { sync } = await sharedWorkspace(SITE_PROJECT, { ...STATE, snapshots: [] });
    expect(sync.syncStatus("p1")).toMatchObject({ checkedAt: null, pulledAt: null });

    await sync.pushNow("p1");
    expect(sync.syncStatus("p1").phase).toBe("idle");
    expect(sync.syncStatus("p1").checkedAt).not.toBeNull();
    expect(sync.syncStatus("p1").pulledAt).toBeNull();

    await sync.pullNow("p1");
    const { checkedAt, pulledAt } = sync.syncStatus("p1");
    expect(pulledAt).not.toBeNull();
    expect(checkedAt).not.toBeNull();
  });
});

describe("Qanto's scenario: many long client comments", () => {
  it("never makes the owner's push outgrow a request: unchanged items aren't resent", async () => {
    const { share, sync, data, actions, store } = await sharedWorkspace(SITE_PROJECT, {
      ...STATE,
      snapshots: [],
    });
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    for (let index = 0; index < 220; index += 1) {
      const form = new FormData();
      form.set(
        "comment",
        JSON.stringify({
          id: `long-${index}`,
          x: 1,
          y: 1,
          body: "x".repeat(SHARE_LIMITS.body),
          author: "Cleo",
        }),
      );
      expect((await client.addComment(form)).ok).toBe(true);
    }

    await sync.pullNow("p1");
    expect(data().comments).toHaveLength(220);

    sent.length = 0;
    await sync.pushNow("p1");
    expect(sync.syncStatus("p1").phase).toBe("idle");
    // Nothing changed on the owner's side: the manifest only, no changes sent.
    expect(await shareRequests("PATCH")).toEqual([]);

    // Resolving one sends just that one, well under the 1 MB body limit.
    actions.setCommentStatus("long-7", "resolved");
    sent.length = 0;
    await sync.pushNow("p1");
    const patches = await shareRequests("PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0]?.bytes).toBeLessThan(SHARE_LIMITS.body + 2_000);
    const sizes = await Promise.all(sent.map((request) => request.bytes));
    expect(Math.max(...sizes)).toBeLessThanOrEqual(SHARE_LIMITS.jsonBytes);
    // The workspace's resolve reaches the link itself (4.12): a push never changes a client's status.
    await store.whenSaved();
    const { shareServices } = await import("../share/server");
    const rows = await (await shareServices()).store.comments(share.id);
    expect(rows.find((row) => row.item.id === "long-7")?.item.status).toBe("resolved");
  }, 120_000);
});

describe("sharing a page project", () => {
  it("uploads each page from the workspace, and a client's page comment comes back on it", async () => {
    const project: Project = {
      id: "p1",
      folderId: "f1",
      name: "Mockups",
      source: {
        kind: "pages",
        origin: "image",
        // Page 1 was migrated from version 2 and still uses its old key.
        pages: [
          { id: "page-1", blobKey: "image:p1", name: "home.png" },
          { id: "pg2", blobKey: "page:pg2", name: "about.png", width: 800, height: 600 },
        ],
        fileName: "home.png",
      },
      createdAt: 0,
      updatedAt: 0,
    };
    const { toShareState } = await import("./share-state");
    const { share, created, sync, data, store } = await sharedWorkspace(project, {
      ...toShareState(project, [], [], []),
      comments: [],
    });
    expect(created.missingBlobs).toEqual(["page:page-1", "page:pg2"]);
    const { storeWorkspaceBlob } = await import("../workspace-client/blob-upload");
    await storeWorkspaceBlob("p1", "image:p1", new Blob([PNG], { type: "image/png" }));
    await storeWorkspaceBlob("p1", "page:pg2", new Blob([JPEG], { type: "image/jpeg" }));

    await sync.pushNow("p1");
    expect(sync.syncStatus("p1").phase).toBe("idle");
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    const page1 = await fetch(client.blobUrl("page:page-1"));
    expect(page1.headers.get("content-type")).toBe("image/png");
    const page2 = await fetch(client.blobUrl("page:pg2"));
    expect(page2.headers.get("content-type")).toBe("image/jpeg");

    const onPage = (id: string, pageId: string) => commentForm(id, true, { pageId });
    expect(await client.addComment(onPage("k-gone", "nope"))).toMatchObject({
      ok: false,
      status: 422,
      error: "unknown-page",
    });
    expect((await client.addComment(onPage("k-page", "pg2"))).ok).toBe(true);

    await sync.pullNow("p1");
    const pulled = data().comments;
    expect(pulled.map(({ id, pageId }) => [id, pageId])).toEqual([["k-page", "pg2"]]);
    expect(pulled[0]?.crop?.blobKey).toBe("crop:k-page");
    // A client's, here at once as after the next read of the workspace.
    expect(pulled[0]?.fromClient).toBe(true);
    await store.whenSaved();
    expect(await store.workspaceBlobs()?.get("crop:k-page")).not.toBeNull();

    // Replacing page 2's picture in place sends it again, under its next revision.
    const { replaceWithImage } = await import("../store/actions");
    const blob = new Blob([PNG], { type: "image/png" });
    const image = { blob, fileName: "about-v2.png", width: 800, height: 600 };
    expect(
      (await replaceWithImage("p1", image, { referenceUrl: undefined, pageId: "pg2" })).ok,
    ).toBe(true);
    await sync.pushNow("p1");
    expect(sync.syncStatus("p1").phase).toBe("idle");
    const replaced = await fetch(client.blobUrl("page:pg2:1"));
    expect(replaced.headers.get("content-type")).toBe("image/png");
    expect((await fetch(client.blobUrl("page:pg2"))).status).toBe(404);
    const view = await client.view();
    expect(view.ok && view.value.project.source).toMatchObject({
      pages: [{ id: "page-1" }, { id: "pg2", name: "about-v2.png", rev: 1 }],
    });
  }, 60_000);
});

describe("a client's edit, end to end (4.12)", () => {
  it("reaches the workspace through the pull, isn't pushed back, and a resolve locks it", async () => {
    const { share, sync, data, store, db, owner, actions } = await sharedWorkspace(SITE_PROJECT, {
      ...STATE,
      snapshots: [],
    });
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    const posted = await client.addComment(commentForm("k-edit", false));
    if (!posted.ok) throw new Error(posted.error);
    await sync.pullNow("p1");
    expect(data().comments.map((c) => c.id)).toEqual(["k-edit"]);

    const edited = await client.editComment("k-edit", "Bigger logo", posted.value.editKey);
    expect(edited).toMatchObject({ ok: true, value: { body: "Bigger logo" } });
    await sync.pullNow("p1");
    const editedAt = edited.ok ? edited.value.editedAt : undefined;
    expect(data().comments[0]).toMatchObject({ body: "Bigger logo", editedAt });
    await store.whenSaved();
    const [saved] = await listComments(db, owner.workspaceId, "p1");
    expect(saved).toMatchObject({ body: "Bigger logo", fromClient: true });
    expect(saved?.editedAt).toBe(editedAt);

    // The owner's copy matches the link's now: a push sends nothing back.
    sent.length = 0;
    await sync.pushNow("p1");
    expect(await shareRequests("PATCH")).toEqual([]);

    // Resolving it in the workspace locks it on the link straight away.
    actions.setCommentStatus("k-edit", "resolved");
    await store.whenSaved();
    const late = await client.editComment("k-edit", "Too late", posted.value.editKey);
    expect(late).toMatchObject({ ok: false, status: 409, error: "locked" });
  }, 60_000);
});

describe("a client's comment posted without its screenshot", () => {
  it("reads as pending on the link and in the workspace, and isn't pushed back", async () => {
    const project: Project = {
      id: "p1",
      folderId: "f1",
      name: "Mockups",
      source: {
        kind: "pages",
        origin: "image",
        pages: [{ id: "pg1", blobKey: "page:pg1", name: "home.png", width: 800, height: 600 }],
        fileName: "home.png",
      },
      createdAt: 0,
      updatedAt: 0,
    };
    const { toShareState } = await import("./share-state");
    const { share, sync, data, store, db, owner } = await sharedWorkspace(
      project,
      toShareState(project, [], [], []),
    );
    const { clientApi } = await import("./api");
    const client = clientApi(share.token);
    const onPage = { pageId: "pg1" };
    expect((await client.addComment(commentForm("k-pending", false, onPage))).ok).toBe(true);
    expect((await client.addComment(commentForm("k-crop", true, onPage))).ok).toBe(true);
    const view = await client.view();
    const onLink = view.ok ? view.value.comments : [];
    expect(onLink.map((c) => [c.id, c.screenshotPending ?? false])).toEqual([
      ["k-pending", true],
      ["k-crop", false],
    ]);

    await sync.pullNow("p1");
    const pending = (comments: ReturnType<typeof data>["comments"]) =>
      comments.map((c) => [c.id, isScreenshotPending(c)]).sort();
    expect(pending(data().comments)).toEqual([
      ["k-crop", false],
      ["k-pending", true],
    ]);
    // Saved to the workspace as a client's comment without a crop: pending after any reload too.
    await store.whenSaved();
    expect(pending(await listComments(db, owner.workspaceId, "p1"))).toEqual([
      ["k-crop", false],
      ["k-pending", true],
    ]);

    // The owner's copy matches the link's: a push sends nothing back.
    sent.length = 0;
    await sync.pushNow("p1");
    expect(await shareRequests("PATCH")).toEqual([]);
  }, 60_000);
});

describe("the team's replies, end to end", () => {
  it("reach the link after their comment, follow edits and deletes, and never carry browser details", async () => {
    const { share, sync, actions } = await sharedWorkspace(SITE_PROJECT, {
      ...STATE,
      snapshots: [],
    });
    const clientInfo = { userAgent: "Mozilla/5.0", viewport: { width: 1440, height: 900 }, dpr: 2 };
    const comment = await actions.addComment({
      id: "c-team",
      projectId: "p1",
      x: 1,
      y: 1,
      body: "Bigger logo",
      author: "Ana",
      clientInfo,
    });
    const reply = await actions.addReply({
      id: "r-team",
      projectId: "p1",
      commentId: "c-team",
      body: "On it.",
      author: "Ana",
      clientInfo,
    });
    expect([comment.ok, reply.ok]).toEqual([true, true]);
    sent.length = 0;
    await sync.pushNow("p1");
    const [push, ...more] = await shareRequests("PATCH");
    expect(more).toEqual([]);
    expect(push).toBeDefined();

    const { clientApi } = await import("./api");
    const guest = clientApi(share.token);
    const read = async () => {
      const view = await guest.view();
      if (!view.ok) throw new Error(view.error);
      return view.value;
    };
    const view = await read();
    expect(view.comments.map((c) => c.id)).toEqual(["c-team"]);
    expect(view.replies).toEqual([
      expect.objectContaining({ id: "r-team", commentId: "c-team", body: "On it.", team: true }),
    ]);
    expect(JSON.stringify(view)).not.toMatch(/clientInfo|Mozilla|viewport|dpr/);

    actions.editReply("r-team", "Done.");
    await sync.pushNow("p1");
    const [edited, ...others] = (await read()).replies;
    expect(others).toEqual([]);
    expect(edited).toMatchObject({ id: "r-team", body: "Done." });
    expect(edited?.editedAt).toBeGreaterThan(0);
    actions.deleteReply("r-team");
    await sync.pushNow("p1");
    expect((await read()).replies).toEqual([]);
  }, 60_000);
});

describe("a guest's reply, end to end", () => {
  it("is pulled under its comment, held while that comment is, saved as a client's and not sent back", async () => {
    const { share, sync, data, store, db, owner, actions } = await sharedWorkspace(SITE_PROJECT, {
      ...STATE,
      snapshots: [],
    });
    const team = await actions.addComment({
      id: "c-team",
      projectId: "p1",
      x: 1,
      y: 1,
      body: "Bigger logo",
      author: "Ana",
    });
    expect(team.ok).toBe(true);
    await sync.pushNow("p1");

    const { call, clientApi, jsonInit } = await import("./api");
    const client = clientApi(share.token);
    const guestReply = (id: string, commentId: string) =>
      call<SharedReply>(
        `/api/s/${share.token}/comments/${commentId}/replies`,
        jsonInit(
          "POST",
          { id, body: "Thanks!", author: "Cleo", clientInfo: { dpr: 2 } },
          { "user-agent": "Mozilla/5.0 (Guest)" },
        ),
      );
    expect((await client.addComment(commentForm("k-crop", true))).ok).toBe(true);
    expect((await guestReply("k-on-team", "c-team")).ok).toBe(true);
    expect((await guestReply("k-on-own", "k-crop")).ok).toBe(true);

    // Its comment's crop fails for now: that comment and its reply wait, the cursor with them.
    failCrops = true;
    await sync.pullNow("p1");
    expect(data().comments.map((c) => c.id)).toEqual(["c-team"]);
    expect(data().replies.map((r) => r.id)).toEqual(["k-on-team"]);
    expect(data().projects[0]?.share?.cursor).toBe(0);
    expect(sync.syncStatus("p1").pullHeld).toBe(true);

    // The next pull brings the comment, then its reply, and moves the cursor on.
    failCrops = false;
    await sync.pullNow("p1");
    expect(
      data()
        .comments.map((c) => c.id)
        .sort(),
    ).toEqual(["c-team", "k-crop"]);
    expect(data().replies.map((r) => [r.id, r.commentId, r.fromClient])).toEqual([
      ["k-on-team", "c-team", true],
      ["k-on-own", "k-crop", true],
    ]);
    expect(data().projects[0]?.share?.cursor).toBeGreaterThan(0);
    expect(sync.syncStatus("p1").pullHeld).toBe(false);

    // Saved to the workspace as guests' replies, with the browser the link recorded.
    await store.whenSaved();
    const saved = await listReplies(db, owner.workspaceId, "p1", owner.userId);
    // Posted in the same millisecond, maybe: in id order then.
    expect(saved.map((r) => [r.id, r.fromClient, r.mine ?? false]).sort()).toEqual([
      ["k-on-own", true, false],
      ["k-on-team", true, false],
    ]);
    for (const reply of saved) {
      expect(reply.clientInfo).toEqual({ userAgent: "Mozilla/5.0 (Guest)", dpr: 2 });
    }
    const { rows } = await db.query(
      "SELECT 1 FROM comment_replies WHERE author_user_id IS NOT NULL OR origin <> 'client'",
    );
    expect(rows).toEqual([]);

    // The owner's copy matches the link's: a push sends nothing back, and nothing comes again.
    sent.length = 0;
    await sync.pushNow("p1");
    expect(await shareRequests("PATCH")).toEqual([]);
    const before = data().replies;
    await sync.pullNow("p1");
    expect(data().replies).toBe(before);

    // The team answers; the guest reads it after their own, marked the team's.
    const answered = await actions.addReply({
      id: "r-team",
      projectId: "p1",
      commentId: "c-team",
      body: "Done.",
      author: "Ana",
    });
    expect(answered.ok).toBe(true);
    await sync.pushNow("p1");
    const view = await client.view();
    const onLink = view.ok ? view.value.replies : [];
    expect(onLink.map((r) => [r.id, r.team ?? false])).toEqual([
      ["k-on-team", false],
      ["k-on-own", false],
      ["r-team", true],
    ]);
  }, 60_000);
});

describe("a team-only change and the owner's push (D10)", () => {
  /** Holds the comment's next team-only PATCH until the returned `release`. */
  function holdTeamOnlyChange(): () => void {
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    held = {
      matches: (request) =>
        request.method === "PATCH" && new URL(request.url).pathname.endsWith("/comments/c-team"),
      gate,
    };
    return release;
  }

  /** The shared workspace with the team's comment `c-team` on its link. */
  async function withTeamComment() {
    const workspace = await sharedWorkspace(SITE_PROJECT, { ...STATE, snapshots: [] });
    const added = await workspace.actions.addComment({
      id: "c-team",
      projectId: "p1",
      x: 1,
      y: 1,
      body: "Bigger logo",
      author: "Ana",
    });
    expect(added.ok).toBe(true);
    await workspace.sync.pushNow("p1");
    const { clientApi } = await import("./api");
    const guest = clientApi(workspace.share.token);
    const view = async () => {
      const read = await guest.view();
      if (!read.ok) throw new Error(read.error);
      return read.value;
    };
    return { ...workspace, view };
  }

  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

  it("waits for a slow hide the server refuses, so a client's unpulled reply stays (B1)", async () => {
    const { share, sync, data, actions, view } = await withTeamComment();
    const { call, jsonInit } = await import("./api");
    const replied = await call<SharedReply>(
      `/api/s/${share.token}/comments/c-team/replies`,
      jsonInit("POST", { id: "k-1", body: "Hm, not sure.", author: "Cleo" }),
    );
    expect(replied.ok).toBe(true);

    const release = holdTeamOnlyChange();
    const hidden = actions.setCommentTeamOnly("c-team", true);
    // Hidden here at once, so the next push would leave it out...
    expect(data().comments[0]?.teamOnly).toBe(true);
    sent.length = 0;
    let pushed = false;
    const push = sync.pushNow("p1").then(() => {
      pushed = true;
    });
    // ...but it waits for the change to be answered.
    await pause(50);
    expect(pushed).toBe(false);
    expect(await shareRequests("PATCH")).toEqual([]);
    release();
    const { HAS_CLIENT_REPLIES } = await import("../workspace-client/mutations");
    expect(await hidden).toEqual({ ok: false, error: HAS_CLIENT_REPLIES });
    await push;
    expect(data().comments[0]?.teamOnly).toBeUndefined();
    const link = await view();
    expect(link.comments.map((comment) => comment.id)).toEqual(["c-team"]);
    expect(link.replies.map((reply) => reply.id)).toEqual(["k-1"]);
  }, 60_000);

  it("pushes a comment shown again once the server has it, never before (issue 1)", async () => {
    const { sync, data, actions, view } = await withTeamComment();
    expect(await actions.setCommentTeamOnly("c-team", true)).toMatchObject({ ok: true });
    await sync.pushNow("p1");
    expect((await view()).comments).toEqual([]);

    const release = holdTeamOnlyChange();
    const shown = actions.setCommentTeamOnly("c-team", false);
    const push = sync.pushNow("p1");
    await pause(50);
    release();
    expect(await shown).toMatchObject({ ok: true });
    await push;
    expect(data().comments[0]?.teamOnly).toBeUndefined();
    expect((await view()).comments.map((comment) => comment.id)).toEqual(["c-team"]);
  }, 60_000);
});
