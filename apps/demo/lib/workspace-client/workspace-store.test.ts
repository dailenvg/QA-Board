import { afterEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import { connectedWorkspace, type Intercept } from "@/test/workspace-client";
import { STATE } from "@/test/share-fixture";
import {
  memberSeat,
  NOW,
  PNG,
  TEST_AUTH_SECRET,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { LIVE } from "@/test/live-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import { createShare } from "../share/service";
import { LIVE_OFF } from "./mutations";
import { deleteFolder, listFolders } from "../workspace/folders";
import { addComment } from "../workspace/comments";
import { ARCHIVE_GRACE_MS } from "../workspace/limits";
import { personKey } from "../workspace/members/person-key";
import {
  createProject,
  getProject,
  listProjects,
  restoreProject,
  trashProject,
} from "../workspace/projects";
import { attachShare, changeShareSettings, getShareLink } from "../workspace/share-links";
import type { FolderShare, WorkspaceData, WorkspaceStart } from "../workspace/types";

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

/** Answers instead of the server while set: a refusal, or a request that never arrives. */
let intercept: Intercept | null = null;

afterEach(() => {
  intercept = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The workspace as the server renders a page of it now, for `owner`. */
async function render(owner: Seat): Promise<WorkspaceStart> {
  const response = await call("GET", `/api/w/${owner.workspaceId}/snapshot`, {
    cookie: owner.cookie,
  });
  return { data: (await response.json()) as WorkspaceData, links: [], folderLinks: [] };
}

/** A connected store; requests go through `intercept` while it's set. */
const connected = (setUp?: (db: Database, workspaceId: string) => Promise<void>) =>
  connectedWorkspace(holder, { setUp, intercept: () => intercept });

describe("the workspace store", () => {
  it("shows a change at once and saves it to the server in order", async () => {
    const { db, owner, store, actions, data } = await connected();
    const folder = actions.createFolder("Clients", "f1");
    if (!folder.ok) throw new Error(folder.error);
    const project = actions.createProject({
      folderId: folder.value.id,
      name: "Homepage",
      source: { kind: "url", url: "https://acme.example/" },
    });
    if (!project.ok) throw new Error(project.error);
    expect(data().projects.map((entry) => entry.name)).toEqual(["Homepage"]);

    await store.whenSaved();
    const saved = await listProjects(db, owner.workspaceId);
    expect(saved.map(({ id, folderId }) => ({ id, folderId }))).toEqual([
      { id: project.value.id, folderId: folder.value.id },
    ]);
  });

  it("rolls back a change to something deleted in another tab, and says so", async () => {
    const { db, owner, store, actions, notices, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    await trashProject(db, owner.workspaceId, "p1", 2);

    expect(actions.renameProject("p1", "Renamed").ok).toBe(true);
    expect(data().projects[0]?.name).toBe("Renamed");
    await store.whenSaved();
    await store.refreshWorkspace();

    expect(notices).toEqual([
      "This project is no longer here. It may have been deleted in another tab.",
    ]);
    expect(data().projects).toEqual([]);
  });

  it("rolls back a change the server never got, and asks to try again", async () => {
    const { store, actions, notices, data } = await connected();
    intercept = () => Promise.reject(new TypeError("offline"));
    actions.renameFolder("f1", "Offline");
    expect(data().folders[0]?.name).toBe("Offline");
    await store.whenSaved();
    intercept = null;

    expect(data().folders[0]?.name).toBe("f1");
    expect(notices).toEqual([
      "That change didn't save and was undone. Check your connection and try again.",
    ]);
  });

  it("never lets a read from the server undo a change still being saved", async () => {
    const { db, owner, store, actions, data } = await connected();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    intercept = (request) =>
      request.method === "PATCH" ? held.then(() => new Response(null, { status: 503 })) : null;
    actions.renameFolder("f1", "Mine");
    await store.refreshWorkspace();
    expect(data().folders[0]?.name).toBe("Mine");

    intercept = null;
    release();
    await store.whenSaved();
    await store.refreshWorkspace();
    // The held request failed: the server's name is back, and nothing else was lost.
    expect(data().folders[0]?.name).toBe("f1");
    expect((await listFolders(db, owner.workspaceId))[0]?.name).toBe("f1");
  });

  it("shows another tab's changes on the next read", async () => {
    const { db, owner, store, data } = await connected();
    await createProject(db, owner.workspaceId, URL_PROJECT("p9"), 1);
    await store.refreshWorkspace();
    expect(data().projects.map((project) => project.id)).toEqual(["p9"]);
  });

  it("shows another tab's folder link on the next read, and this tab's own change at once", async () => {
    const { owner, store } = await connected();
    expect(store.getFolderLinks()).toEqual([]);
    const made = await call("POST", `/api/w/${owner.workspaceId}/folders/f1/share-link`, {
      cookie: owner.cookie,
    });
    expect(made.status).toBe(201);
    const { token } = (await made.json()) as { token: string };
    await store.refreshWorkspace();
    expect(store.getFolderLinks()).toEqual([
      expect.objectContaining({ folderId: "f1", token, entryProjectIds: [] }),
    ]);

    store.putFolderLink("f1", null);
    expect(store.getFolderLinks()).toEqual([]);
  });

  it("drops a read that was on its way when this tab changed a folder link", async () => {
    const { owner, store } = await connected();
    // What the server answered before the link: the read lands after this tab made it.
    const stale = await (
      await call("GET", `/api/w/${owner.workspaceId}/snapshot`, { cookie: owner.cookie })
    ).text();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    intercept = (request) =>
      request.url.endsWith("/snapshot")
        ? held.then(() => new Response(stale, { headers: { "content-type": "application/json" } }))
        : null;
    const reading = store.refreshWorkspace();
    const made = await call("POST", `/api/w/${owner.workspaceId}/folders/f1/share-link`, {
      cookie: owner.cookie,
    });
    const link = (await made.json()) as Omit<FolderShare, "folderId" | "entryProjectIds">;
    const share: FolderShare = {
      folderId: "f1",
      id: link.id,
      token: link.token,
      createdAt: link.createdAt,
      clientName: link.clientName,
      passwordSetAt: link.passwordSetAt,
      invitedCount: link.invitedCount,
      entryProjectIds: [],
    };
    store.putFolderLink("f1", share);
    intercept = null;
    release();
    await reading;
    expect(store.getFolderLinks()).toEqual([expect.objectContaining({ id: link.id })]);
  });

  it("a poll joins a read on its way, and waits for this tab's saves before reading", async () => {
    const { db, owner, store, actions, data } = await connected();
    const readAt = store.workspaceReadAt();
    let reads = 0;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    intercept = (request) => {
      if (request.url.endsWith("/snapshot")) reads += 1;
      return request.method === "PATCH" ? held.then(() => Response.json({})) : null;
    };

    await Promise.all([store.refreshWorkspace(), store.pollWorkspace()]);
    expect(reads).toBe(1);
    expect(store.workspaceReadAt()).toBeGreaterThanOrEqual(readAt);

    actions.renameFolder("f1", "Mine");
    await createProject(db, owner.workspaceId, URL_PROJECT("p9"), 1);
    const polled = store.pollWorkspace();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads).toBe(1);
    intercept = (request) => {
      if (request.url.endsWith("/snapshot")) reads += 1;
      return null;
    };
    release();
    await polled;
    expect(reads).toBe(2);
    expect(data().projects.map((project) => project.id)).toEqual(["p9"]);
  });

  it("files a restored project whose folder is gone into a new folder", async () => {
    const { db, owner, store, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      await trashProject(db, id, "p1", 2);
      await deleteFolder(db, id, "f1");
      await restoreProject(db, id, "p1");
    });
    const [folder] = data().folders;
    expect(folder?.name).toBe("Restored projects");
    expect(data().projects[0]?.folderId).toBe(folder?.id);

    await store.whenSaved();
    expect((await listProjects(db, owner.workspaceId))[0]?.folderId).toBe(folder?.id);
  });

  it("files the same way in two tabs at once, making one folder", async () => {
    const { db, owner, store, notices, start } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      await trashProject(db, id, "p1", 2);
      await deleteFolder(db, id, "f1");
      await restoreProject(db, id, "p1");
    });
    // A second tab, on the same server render, files too before the first one's saves land.
    vi.resetModules();
    const other = await import("./workspace-store");
    const otherNotices: string[] = [];
    other.subscribeNotices((message) => otherNotices.push(message));
    other.connectWorkspace(start);
    await Promise.all([store.whenSaved(), other.whenSaved()]);

    expect((await listFolders(db, owner.workspaceId)).map((folder) => folder.name)).toEqual([
      "Restored projects",
    ]);
    expect([...notices, ...otherNotices]).toEqual([]);
  });

  it("uploads a file once its project is saved, and reads it back by its logical key", async () => {
    const { store, actions } = await connected();
    const project = actions.createProject({
      folderId: "f1",
      name: "Shot",
      source: { kind: "url", url: "https://acme.example/" },
    });
    if (!project.ok) throw new Error(project.error);
    const { storeWorkspaceBlob } = await import("./blob-upload");
    const blob = new Blob([PNG], { type: "image/png" });
    expect(await storeWorkspaceBlob(project.value.id, "snapshot:s1", blob)).toEqual({ ok: true });
    actions.addSnapshot({
      id: "s1",
      projectId: project.value.id,
      width: 800,
      height: 600,
      blobKey: "snapshot:s1",
      sourceUrl: "https://acme.example/",
    });
    await store.whenSaved();

    // A fresh tab has nothing held: the image comes from the server.
    vi.resetModules();
    const fresh = await import("./workspace-store");
    const snapshot = await fetch(`/api/w/${store.connectedWorkspaceId() ?? ""}/snapshot`);
    fresh.connectWorkspace({
      data: (await snapshot.json()) as WorkspaceData,
      links: [],
      folderLinks: [],
    });
    const read = await fresh.workspaceBlobs()?.get("snapshot:s1");
    expect(new Uint8Array((await read?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(PNG);
    expect(await fresh.workspaceBlobs()?.get("snapshot:unknown")).toBeNull();
  });

  it("keeps live-frame pins on the screenshot's page after a refresh", async () => {
    const { store, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      const pin = { x: 12, y: 40, body: "Hero", author: "Ana", status: "active" as const };
      await addComment(db, id, "p1", { id: "frame", ...pin }, null, 1);
    });
    const image = { blob: new Blob([PNG], { type: "image/png" }), fileName: "shot.png" };
    const replaced = await actions.replaceWithImage(
      "p1",
      { ...image, width: 800, height: 600 },
      { referenceUrl: "https://acme.example/", pageId: null },
    );
    expect(replaced.ok).toBe(true);
    const project = data().projects[0];
    const page = project?.source.kind === "pages" ? project.source.pages[0] : undefined;
    expect(data().comments[0]).toMatchObject({ pageId: page?.id, x: 12, y: 40 });

    await store.refreshWorkspace();
    expect(data().comments[0]).toMatchObject({ pageId: page?.id, x: 12, y: 40 });
  });

  it("rolls back a live-site comment refused as live-off, and marks it for the composer (F5)", async () => {
    const { store, actions, notices, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    const pin = { projectId: "p1", x: 30, y: 40, body: "Price", author: "Ana", live: LIVE };
    const added = await actions.addComment({ id: "c-live", ...pin });
    expect(added).toEqual({ ok: false, error: LIVE_OFF, liveOff: true });
    expect(data().comments).toEqual([]);
    await store.whenSaved();
    // Quiet: the composer keeps the draft and says so itself (W20, W54).
    expect(notices).toEqual([]);
  });

  it("archives at once with its deletion date, saves it, and unarchives the same way", async () => {
    const { db, owner, store, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    const before = Date.now();
    expect(actions.setProjectArchived("p1", true).ok).toBe(true);
    const archived = data().projects[0];
    expect(archived?.archivedAt).toBeGreaterThanOrEqual(before);
    expect(archived?.deleteAfter).toBe((archived?.archivedAt ?? 0) + ARCHIVE_GRACE_MS);
    await store.whenSaved();
    const saved = await getProject(db, owner.workspaceId, "p1");
    expect(saved?.archivedAt).not.toBeNull();
    expect(saved?.deleteAfter).toBe((saved?.archivedAt ?? 0) + ARCHIVE_GRACE_MS);

    // The server's dates come back on the next read.
    await store.refreshWorkspace();
    expect(data().projects[0]).toMatchObject({
      archivedAt: saved?.archivedAt,
      deleteAfter: saved?.deleteAfter,
    });

    expect(actions.setProjectArchived("p1", false).ok).toBe(true);
    expect(data().projects[0]).not.toHaveProperty("archivedAt");
    expect(data().projects[0]).not.toHaveProperty("deleteAfter");
    await store.whenSaved();
    expect(await getProject(db, owner.workspaceId, "p1")).toMatchObject({
      archivedAt: null,
      deleteAfter: null,
    });
  });

  it("sets a cleaned-up label, saves it, and clears it", async () => {
    const { db, owner, store, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    actions.setProjectLabel("p1", "  Client   review ");
    expect(data().projects[0]?.label).toBe("Client review");
    await store.whenSaved();
    expect((await getProject(db, owner.workspaceId, "p1"))?.label).toBe("Client review");

    actions.setProjectLabel("p1", null);
    expect(data().projects[0]).not.toHaveProperty("label");
    await store.whenSaved();
    expect((await getProject(db, owner.workspaceId, "p1"))?.label).toBeNull();
  });

  it("sets a stage at once, saves it with its audit entry, and clears it", async () => {
    const { db, owner, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    const saved = actions.setProjectStage("p1", "approved");
    expect(data().projects[0]?.stage).toBe("approved");
    expect(await saved).toEqual({ ok: true, value: undefined });
    expect(await getProject(db, owner.workspaceId, "p1")).toMatchObject({ stage: "approved" });

    expect((await actions.setProjectStage("p1", null)).ok).toBe(true);
    expect(data().projects[0]).not.toHaveProperty("stage");
    expect(data().projects[0]).not.toHaveProperty("stageChangedAt");
    expect((await getProject(db, owner.workspaceId, "p1"))?.stage).toBeNull();
    const { rows } = await db.query(
      "SELECT actor_user_id, meta FROM audit_log WHERE action = 'project.stage_changed' ORDER BY id",
    );
    expect(rows).toEqual([
      { actor_user_id: owner.userId, meta: { fields: ["stage"], stage: "approved" } },
      { actor_user_id: owner.userId, meta: { fields: ["stage"], stage: null } },
    ]);
  });

  it("rolls back a stage the server refused, and leaves the caller to say so", async () => {
    const { db, owner, store, actions, notices, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    intercept = () => Promise.resolve(Response.json({ error: "storage" }, { status: 500 }));
    const saved = actions.setProjectStage("p1", "on-hold");
    expect(data().projects[0]?.stage).toBe("on-hold");
    expect((await saved).ok).toBe(false);
    expect(data().projects[0]).not.toHaveProperty("stage");
    await store.whenSaved();
    // Quiet: the stage's own toast offers Retry, so no second notice.
    expect(notices).toEqual([]);
    expect((await getProject(db, owner.workspaceId, "p1"))?.stage).toBeNull();
  });

  it("sets a link's password on the server, keeping only when it was set, and removes it", async () => {
    const { db, owner, store, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      const share = await createShare(
        { store: createPostgresStore(db), blobs: inlineBackend },
        STATE,
        NOW,
      );
      const proof = { shareId: share.shareId, token: share.token, ownerKey: share.ownerKey };
      await db.transaction((tx) => attachShare(tx, id, "p1", proof, NOW, TEST_AUTH_SECRET));
    });
    // The link's secrets come from the server's read, as on a first visit.
    await store.refreshWorkspace();
    expect(data().projects[0]?.share).not.toHaveProperty("passwordSetAt");

    const secret = "correct horse battery";
    expect(await actions.setSharePassword("p1", secret)).toEqual({ ok: true, value: undefined });
    const setAt = data().projects[0]?.share?.passwordSetAt;
    expect(setAt).toEqual(expect.any(Number));
    expect(JSON.stringify(data())).not.toContain(secret);
    expect(await getShareLink(db, owner.workspaceId, "p1", TEST_AUTH_SECRET)).toMatchObject({
      hasPassword: true,
      passwordSetAt: setAt,
    });
    // Another read keeps it: the server's summary says so too.
    await store.refreshWorkspace();
    expect(data().projects[0]?.share?.passwordSetAt).toBe(setAt);

    expect((await actions.setSharePassword("p1", null)).ok).toBe(true);
    expect(data().projects[0]?.share).not.toHaveProperty("passwordSetAt");
    expect(await getShareLink(db, owner.workspaceId, "p1", TEST_AUTH_SECRET)).toMatchObject({
      hasPassword: false,
    });
  });

  it("says an attach lost to another tab's link, and reads that link in instead", async () => {
    const services = (db: Database) => ({ store: createPostgresStore(db), blobs: inlineBackend });
    let first = "";
    const { db, actions } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      const share = await createShare(services(db), STATE, NOW);
      first = share.shareId;
      const proof = { shareId: share.shareId, token: share.token, ownerKey: share.ownerKey };
      await db.transaction((tx) => attachShare(tx, id, "p1", proof, NOW, TEST_AUTH_SECRET));
    });
    // Made now: an unattached share expires 30 days after it's made, by the server's clock.
    const mine = await createShare(services(db), STATE, Date.now());
    const attached = await actions.shareProject("p1", {
      id: mine.shareId,
      token: mine.token,
      ownerKey: mine.ownerKey,
      createdAt: NOW,
      cursor: 0,
      reviewWindowHours: 72,
      reviewEndsAt: NOW + 72 * 3_600_000,
    });
    expect(attached).toMatchObject({ ok: false, linked: true });
    const { rereadShare } = await import("@/lib/share-client/linked-share");
    expect((await rereadShare("p1"))?.id).toBe(first);
  });

  it("extends and pauses a link only as the server answers, and says why one is refused", async () => {
    const { db, owner, store, actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
      const share = await createShare(
        { store: createPostgresStore(db), blobs: inlineBackend },
        STATE,
        NOW,
      );
      const proof = { shareId: share.shareId, token: share.token, ownerKey: share.ownerKey };
      await db.transaction((tx) => attachShare(tx, id, "p1", proof, NOW, TEST_AUTH_SECRET));
    });
    await store.refreshWorkspace();
    const pausing = actions.setCommentsPaused("p1", true);
    // Nothing changes here until the server has answered.
    expect(data().projects[0]?.share).not.toHaveProperty("commentsPausedAt");
    const paused = await pausing;
    expect(paused).toMatchObject({ ok: true, value: { closure: "comments-paused" } });
    expect(data().projects[0]?.share?.commentsPausedAt).toEqual(expect.any(Number));
    const extended = await actions.extendReview("p1", "7d");
    expect(extended.ok).toBe(true);
    const share = data().projects[0]?.share;
    expect(share?.extendedUntil).toEqual(expect.any(Number));
    expect(share?.reviewEndsAt).toBe(share?.extendedUntil);
    // Extend never resumes.
    expect(share?.commentsPausedAt).toEqual(expect.any(Number));
    await store.refreshWorkspace();
    expect(data().projects[0]?.share?.extendedUntil).toBe(share?.extendedUntil);
    expect((await actions.setCommentsPaused("p1", false)).ok).toBe(true);
    expect(data().projects[0]?.share).not.toHaveProperty("commentsPausedAt");

    // Another tab set No limit: refused, and the next read shows it here.
    await changeShareSettings(
      db,
      { userId: owner.userId, workspaceId: owner.workspaceId },
      "p1",
      { reviewWindow: "none" },
      NOW,
    );
    expect(await actions.extendReview("p1", "24h")).toEqual({
      ok: false,
      error: "Someone set this link to No limit, so there's nothing to extend.",
      noLimit: true,
    });
    await store.refreshWorkspace();
    expect(data().projects[0]?.share).toMatchObject({
      reviewWindowHours: null,
      reviewEndsAt: null,
    });
  });

  it("keeps the link as it was when its password is refused, and says why", async () => {
    const { actions, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    // No link on the server: 404.
    expect(await actions.setSharePassword("p1", "correct horse battery")).toEqual({
      ok: false,
      error: "This share link is no longer here. It may have been revoked in another tab.",
    });
    expect(data().projects[0]).not.toHaveProperty("share");
  });

  it("rolls back an archive the server refused, and says so", async () => {
    const { db, owner, store, actions, notices, data } = await connected(async (db, id) => {
      await createProject(db, id, URL_PROJECT("p1"), 1);
    });
    await trashProject(db, owner.workspaceId, "p1", 2);
    actions.setProjectArchived("p1", true);
    expect(data().projects[0]?.archivedAt).toBeDefined();
    await store.whenSaved();
    await store.refreshWorkspace();
    expect(notices).toEqual([
      "This project is no longer here. It may have been deleted in another tab.",
    ]);
    expect(data().projects).toEqual([]);
  });

  it("shows the signed-out state once the session is gone, and the workspace once back", async () => {
    const { db, owner, store, actions, data } = await connected();
    const { rows } = await db.query<Record<string, unknown>>("SELECT * FROM sessions");
    await db.query("DELETE FROM sessions");
    actions.renameFolder("f1", "Late");
    await store.whenSaved();
    expect(store.getWorkspaceState()).toEqual({ status: "error", reason: "signed-out" });

    // Signed in again (the session is back) and the page renders the workspace anew.
    const [session] = rows;
    await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
      session?.token_hash,
      session?.user_id,
      session?.expires_at,
    ]);
    store.connectWorkspace(await render(owner));
    expect(store.getWorkspaceState().status).toBe("ready");
    expect(data().folders[0]?.name).toBe("f1");
  });

  it("recovers from the signed-out state on a read that works", async () => {
    const { store } = await connected();
    intercept = (request) =>
      request.url.endsWith("/snapshot")
        ? Promise.resolve(Response.json({ error: "unauthenticated" }, { status: 401 }))
        : null;
    await store.refreshWorkspace();
    expect(store.getWorkspaceState()).toEqual({ status: "error", reason: "signed-out" });
    intercept = null;
    await store.refreshWorkspace();
    expect(store.getWorkspaceState().status).toBe("ready");
  });

  it("moves on to a newer server render without reading the workspace again", async () => {
    const { db, owner, store, data } = await connected();
    await createProject(db, owner.workspaceId, URL_PROJECT("p9"), 1);
    const next = await render(owner);
    const reads: string[] = [];
    intercept = (request) => {
      reads.push(new URL(request.url).pathname);
      return null;
    };
    store.connectWorkspace(next);
    expect(data().projects.map((project) => project.id)).toEqual(["p9"]);
    expect(store.getWorkspaceState()).toBe(store.startState(next));
    await store.whenSaved();
    expect(reads).toEqual([]);
  });

  it("never lets an older server render undo this tab's changes", async () => {
    const { owner, store, actions, data, start } = await connected();
    const before = await render(owner);
    actions.renameFolder("f1", "Mine");
    // A render from before the rename, handed in while it's being saved, and one shown already.
    store.connectWorkspace(before);
    store.connectWorkspace(start);
    expect(data().folders[0]?.name).toBe("Mine");
    await store.whenSaved();
    await store.refreshWorkspace();
    expect(data().folders[0]?.name).toBe("Mine");
  });

  it("sends an assignment's Undo as a restore, so the server emails nobody (D34)", async () => {
    let ben = "";
    const { owner, store, actions } = await connected(async (db, workspaceId) => {
      await createProject(db, workspaceId, URL_PROJECT("p1"), NOW);
      ben = (await memberSeat(db, workspaceId, undefined, "Ben Ito")).userId;
      // A client's comment (no author account): any member assigns any comment.
      const comment = {
        id: "c1",
        x: 1,
        y: 1,
        body: "Hi",
        author: "Cleo",
        status: "active" as const,
      };
      await addComment(db, workspaceId, "p1", comment, null, NOW);
    });
    const bodies: Array<Promise<unknown>> = [];
    intercept = (request) => {
      if (request.method === "PATCH") bodies.push(request.clone().json());
      return null;
    };
    const key = personKey(owner.workspaceId, ben);
    expect((await actions.setCommentAssignee("c1", key)).ok).toBe(true);
    expect((await actions.setCommentAssignee("c1", null, true)).ok).toBe(true);
    await store.whenSaved();
    expect(await Promise.all(bodies)).toEqual([
      { assignee: key },
      { assignee: null, restore: true },
    ]);
  });
});

describe("comment reactions in the workspace store", () => {
  const comment = { id: "c1", x: 1, y: 1, body: "Hi", author: "Cleo", status: "active" as const };
  const withComment = () =>
    connected(async (db, workspaceId) => {
      await createProject(db, workspaceId, URL_PROJECT("p1"), NOW);
      await addComment(db, workspaceId, "p1", comment, null, NOW);
    });
  const loveOf = (data: () => { comments: readonly { reactions?: unknown }[] }) =>
    (data().comments[0]?.reactions as { love?: { count: number; mine: boolean } } | undefined)
      ?.love;

  it("shows the member's reaction at once, keeps it on the next read, and takes it back", async () => {
    const { store, actions, data } = await withComment();
    const saving = actions.setReaction({ commentId: "c1" }, "love", true);
    expect(loveOf(data)).toMatchObject({ count: 1, mine: true });
    expect((await saving).ok).toBe(true);
    await store.refreshWorkspace();
    expect(loveOf(data)).toMatchObject({ count: 1, mine: true });

    expect((await actions.setReaction({ commentId: "c1" }, "love", false)).ok).toBe(true);
    expect(data().comments[0]).not.toHaveProperty("reactions");
    await store.refreshWorkspace();
    expect(data().comments[0]).not.toHaveProperty("reactions");
  });

  it("rolls a toggle the server never got back, quietly, with the network copy for its toast", async () => {
    const { store, actions, notices, data } = await withComment();
    intercept = () => Promise.reject(new TypeError("offline"));
    const saving = actions.setReaction({ commentId: "c1" }, "hmm", true);
    expect(data().comments[0]?.reactions?.hmm?.mine).toBe(true);
    expect(await saving).toEqual({ ok: false, error: "Couldn't add your reaction." });
    await store.whenSaved();
    intercept = null;
    expect(data().comments[0]).not.toHaveProperty("reactions");
    // The caller toasts it (with Retry), so the store says nothing of its own.
    expect(notices).toEqual([]);
  });

  it("words any other refusal as unavailable, and sends nothing for a repeat", async () => {
    const { store, actions } = await withComment();
    const sent: string[] = [];
    intercept = (request) => {
      if (request.method === "GET") return null;
      sent.push(request.method);
      return Promise.resolve(Response.json({ error: "forbidden" }, { status: 403 }));
    };
    expect(await actions.setReaction({ commentId: "c1" }, "wow", true)).toEqual({
      ok: false,
      error: "Your reaction didn't save. Reload the page and try again.",
    });
    await store.whenSaved();
    intercept = (request) => {
      if (request.method !== "GET") sent.push(request.method);
      return null;
    };
    // Rolled back already: taking it off again is a repeat, so nothing goes out.
    expect((await actions.setReaction({ commentId: "c1" }, "wow", false)).ok).toBe(true);
    expect(sent).toEqual(["PUT"]);
  });
});
