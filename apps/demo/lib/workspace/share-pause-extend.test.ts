import { describe, expect, it } from "vitest";
import { JPEG, STATE } from "@/test/share-fixture";
import {
  addFolder,
  NOW,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
} from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend, type BlobBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import type { ShareServices } from "../share/server";
import type { BlobLocation } from "../share/types";
import {
  addClientComment,
  addClientReply,
  captureForClient,
  clientShare,
  clientView,
  createShare,
  editClientComment,
} from "../share/service";
import { createProject, getProject, trashProject } from "./projects";
import {
  attachShare,
  changeShareSettings,
  extendReview,
  getShareLink,
  setCommentsPaused,
} from "./share-links";

const HOUR = 60 * 60 * 1000;
const PAUSED = { ok: false, status: 403, error: "comments-paused" };
const CLOSED = { ok: false, status: 403, error: "review-closed" };

/** A workspace with a live project `p1` whose link was made at `NOW` (72 hours), and `p2` without one. */
async function setup() {
  const fixture = await twoWorkspaces();
  const { db, a } = fixture;
  await addFolder(db, a.workspaceId);
  await createProject(db, a.workspaceId, URL_PROJECT("p1"), NOW);
  await createProject(db, a.workspaceId, URL_PROJECT("p2"), NOW);
  const services: ShareServices = { store: createPostgresStore(db), blobs: inlineBackend };
  const created = await createShare(services, { ...STATE, comments: [], replies: [] }, NOW);
  const proof = { shareId: created.shareId, token: created.token, ownerKey: created.ownerKey };
  await db.transaction((tx) => attachShare(tx, a.workspaceId, "p1", proof, NOW, TEST_AUTH_SECRET));
  const actor = { userId: a.userId, workspaceId: a.workspaceId };
  /** The link as a guest's request finds it at `at`. */
  const guestShare = async (at = NOW) => {
    const share = await clientShare(services.store, created.token, at);
    if (!share) throw new Error("no share");
    return share;
  };
  return { ...fixture, services, created, actor, guestShare };
}

async function auditRows(db: Database) {
  const { rows } = await db.query<{ action: string; meta: Record<string, unknown> }>(
    "SELECT action, meta FROM audit_log ORDER BY id",
  );
  return rows;
}

const comment = (id: string) => ({ id, x: 5, y: 5, body: "From the client", author: "Cleo" });
const cropped = (id: string) => ({
  ...comment(id),
  crop: { rect: { x: 0, y: 0, width: 4, height: 4 } },
});
const reply = (id: string, commentId: string) => ({ id, commentId, body: "Yes", author: "Cleo" });
const capture = (_url: URL, width: number) =>
  Promise.resolve({ body: JPEG, contentType: "image/jpeg", width, height: 900, scale: 1 });

describe("Extend", () => {
  it("adds to the window's end while it's open, and audits how much", async () => {
    const { db, actor } = await setup();
    const extended = await extendReview(db, actor, "p1", "24h", NOW + HOUR);
    expect(extended).toEqual({
      ok: true,
      value: {
        reviewWindowHours: 72,
        reviewEndsAt: NOW + 96 * HOUR,
        extendedUntil: NOW + 96 * HOUR,
        commentsPausedAt: null,
        signOff: null,
        closure: "open",
      },
    });
    const again = await extendReview(db, actor, "p1", "7d", NOW + 2 * HOUR);
    expect(again).toMatchObject({ ok: true, value: { reviewEndsAt: NOW + 264 * HOUR } });
    expect(await auditRows(db)).toEqual([
      { action: "share.review_extended", meta: { fields: ["reviewEndsAt"], extendBy: "24h" } },
      { action: "share.review_extended", meta: { fields: ["reviewEndsAt"], extendBy: "7d" } },
    ]);
  });

  it("reopens a closed review from now, so guests can comment again", async () => {
    const { db, actor, services, guestShare } = await setup();
    const late = NOW + 100 * HOUR;
    expect(
      await addClientComment(services, await guestShare(late), comment("k-1"), null, late),
    ).toMatchObject(CLOSED);
    const extended = await extendReview(db, actor, "p1", "72h", late);
    expect(extended).toMatchObject({ ok: true, value: { reviewEndsAt: late + 72 * HOUR } });
    const share = await guestShare(late + 1);
    expect(await addClientComment(services, share, comment("k-1"), null, late + 1)).toMatchObject({
      ok: true,
    });
    expect(await clientView(services.store, share, "token")).toMatchObject({
      reviewEndsAt: late + 72 * HOUR,
      reviewWindowHours: 72,
      reviewExtended: true,
      commentsPaused: false,
    });
  });

  it("answers no-limit on a link without a limit, changing nothing", async () => {
    const { db, actor } = await setup();
    await changeShareSettings(db, actor, "p1", { reviewWindow: "none" }, NOW);
    expect(await extendReview(db, actor, "p1", "24h", NOW)).toEqual({
      ok: false,
      reason: "no-limit",
    });
    expect(await getShareLink(db, actor.workspaceId, "p1", TEST_AUTH_SECRET)).toMatchObject({
      reviewEndsAt: null,
      extendedUntil: null,
    });
    expect((await auditRows(db)).map((row) => row.action)).toEqual(["share.settings_changed"]);
  });

  it("is replaced by a window chosen again, which counts from the link's creation", async () => {
    const { db, actor } = await setup();
    await extendReview(db, actor, "p1", "7d", NOW + HOUR);
    expect(await changeShareSettings(db, actor, "p1", { reviewWindow: "24h" }, NOW + 2)).toEqual({
      reviewWindowHours: 24,
      reviewEndsAt: NOW + 24 * HOUR,
      extendedUntil: null,
      commentsPausedAt: null,
      clientName: null,
    });
    // A client name alone keeps the extension.
    await extendReview(db, actor, "p1", "24h", NOW + 3);
    const named = await changeShareSettings(db, actor, "p1", { clientName: "Bravo" }, NOW + 4);
    expect(named).toMatchObject({ extendedUntil: NOW + 48 * HOUR });
  });

  it("is replaced by a window sent when the link is attached again, and kept without one", async () => {
    const { db, a, actor, created } = await setup();
    const proof = { shareId: created.shareId, token: created.token, ownerKey: created.ownerKey };
    const attach = (input: Parameters<typeof attachShare>[3]) =>
      db.transaction((tx) => attachShare(tx, a.workspaceId, "p1", input, NOW, TEST_AUTH_SECRET));
    await extendReview(db, actor, "p1", "7d", NOW + HOUR);
    await setCommentsPaused(db, actor, "p1", true, NOW + 2);
    // A retried attach without a window keeps the extension.
    expect(await attach(proof)).toMatchObject({ ok: true });
    expect(await getShareLink(db, a.workspaceId, "p1", TEST_AUTH_SECRET)).toMatchObject({
      extendedUntil: NOW + 240 * HOUR,
    });
    // With one, the window counts from the link's creation again; the pause stays.
    expect(await attach({ ...proof, reviewWindow: "24h" })).toMatchObject({ ok: true });
    expect(await getShareLink(db, a.workspaceId, "p1", TEST_AUTH_SECRET)).toMatchObject({
      reviewWindowHours: 24,
      reviewEndsAt: NOW + 24 * HOUR,
      extendedUntil: null,
      commentsPausedAt: NOW + 2,
    });
  });

  it("finds no link on a project without one, in the trash, or of another workspace", async () => {
    const { db, a, b, actor } = await setup();
    const theirs = { userId: b.userId, workspaceId: b.workspaceId };
    expect(await extendReview(db, theirs, "p1", "24h", NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await setCommentsPaused(db, theirs, "p1", true, NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await extendReview(db, actor, "p2", "24h", NOW)).toMatchObject({ reason: "not-found" });
    await trashProject(db, a.workspaceId, "p1", NOW);
    expect(await extendReview(db, actor, "p1", "24h", NOW)).toMatchObject({ reason: "not-found" });
    expect(await setCommentsPaused(db, actor, "p1", true, NOW)).toMatchObject({
      reason: "not-found",
    });
    expect(await auditRows(db)).toEqual([]);
  });
});

describe("Pause", () => {
  it("pauses and resumes, keeping when it began, and audits each change once", async () => {
    const { db, actor, a } = await setup();
    expect(await setCommentsPaused(db, actor, "p1", true, NOW + 5)).toEqual({
      ok: true,
      value: {
        reviewWindowHours: 72,
        reviewEndsAt: NOW + 72 * HOUR,
        extendedUntil: null,
        commentsPausedAt: NOW + 5,
        signOff: null,
        closure: "comments-paused",
      },
    });
    expect(await setCommentsPaused(db, actor, "p1", true, NOW + 6)).toMatchObject({
      value: { commentsPausedAt: NOW + 5 },
    });
    expect((await getProject(db, a.workspaceId, "p1"))?.share).toMatchObject({
      commentsPausedAt: NOW + 5,
      extendedUntil: null,
    });
    expect(await setCommentsPaused(db, actor, "p1", false, NOW + 7)).toMatchObject({
      value: { commentsPausedAt: null, closure: "open" },
    });
    expect(await setCommentsPaused(db, actor, "p1", false, NOW + 8)).toMatchObject({ ok: true });
    expect(await auditRows(db)).toEqual([
      { action: "share.comments_paused", meta: { fields: ["commentsPaused"] } },
      { action: "share.comments_resumed", meta: { fields: ["commentsPaused"] } },
    ]);
  });

  it("survives an Extend and a window chosen again: neither resumes", async () => {
    const { db, actor } = await setup();
    await setCommentsPaused(db, actor, "p1", true, NOW);
    expect(await extendReview(db, actor, "p1", "24h", NOW + 1)).toMatchObject({
      value: { commentsPausedAt: NOW, closure: "comments-paused" },
    });
    expect(
      await changeShareSettings(db, actor, "p1", { reviewWindow: "7d" }, NOW + 2),
    ).toMatchObject({ commentsPausedAt: NOW });
  });

  it("refuses every guest write while paused, keeps the link readable, and takes them again on resume", async () => {
    const { db, actor, services, guestShare } = await setup();
    const open = await guestShare();
    const posted = await addClientComment(services, open, comment("k-1"), null, NOW);
    if (!posted.ok) throw new Error("not posted");
    await setCommentsPaused(db, actor, "p1", true, NOW + 1);
    const paused = await guestShare(NOW + 2);
    expect(await addClientComment(services, paused, comment("k-2"), null, NOW + 2)).toEqual(PAUSED);
    expect(await addClientComment(services, paused, cropped("k-3"), JPEG, NOW + 2)).toEqual(PAUSED);
    expect(await addClientReply(services, paused, reply("r-1", "k-1"), NOW + 2)).toEqual(PAUSED);
    expect(
      await editClientComment(services, paused, "k-1", posted.value.editKey, "Changed", NOW + 2),
    ).toEqual(PAUSED);
    let captured = false;
    const watched = (url: URL, width: number) => {
      captured = true;
      return capture(url, width);
    };
    expect(await captureForClient(services, paused, 1024, watched, NOW + 2)).toEqual(PAUSED);
    expect(captured).toBe(false);
    const view = await clientView(services.store, paused, "token");
    expect(view).toMatchObject({ commentsPaused: true, reviewEndsAt: NOW + 72 * HOUR });
    expect(view.comments.map((row) => [row.id, row.body])).toEqual([["k-1", "From the client"]]);
    expect(JSON.stringify(view)).not.toContain(String(NOW + 1));

    await setCommentsPaused(db, actor, "p1", false, NOW + 3);
    const resumed = await guestShare(NOW + 4);
    expect(await addClientComment(services, resumed, comment("k-2"), null, NOW + 4)).toMatchObject({
      ok: true,
    });
    expect(await addClientReply(services, resumed, reply("r-1", "k-1"), NOW + 4)).toMatchObject({
      ok: true,
    });
  });

  it("never shows a comment whose crop was still uploading when the Pause came in", async () => {
    const { db, actor, services, guestShare } = await setup();
    const share = await guestShare();
    const discarded: BlobLocation[] = [];
    // The Pause commits while the crop is stored: after the claim, before the confirm.
    const pausingBackend: BlobBackend = {
      ...inlineBackend,
      async save(shareId, key, bytes, contentType, signal) {
        await setCommentsPaused(db, actor, "p1", true, NOW + 1);
        return inlineBackend.save(shareId, key, bytes, contentType, signal);
      },
      discard: (locations) => {
        discarded.push(...locations);
        return Promise.resolve();
      },
    };
    const uploading = { store: services.store, blobs: pausingBackend };
    expect(await addClientComment(uploading, share, cropped("k-1"), JPEG, NOW + 2)).toEqual(PAUSED);
    expect(await services.store.comments(share.id, { includePending: true })).toEqual([]);
    const keys = (await services.store.blobSizes(share.id)).map((blob) => blob.key);
    expect(keys.filter((key) => key.startsWith("crop:"))).toEqual([]);
    expect(discarded).toEqual([{ kind: "inline", bytes: JPEG }]);
  });

  it("refuses a write whose request read the link before the Pause", async () => {
    const { db, actor, services, guestShare } = await setup();
    // Read as the request began: still taking comments.
    const stale = await guestShare();
    const posted = await addClientComment(services, stale, comment("k-1"), null, NOW);
    if (!posted.ok) throw new Error("not posted");
    await setCommentsPaused(db, actor, "p1", true, NOW + 1);
    expect(await addClientComment(services, stale, comment("k-2"), null, NOW + 2)).toEqual(PAUSED);
    expect(await addClientComment(services, stale, cropped("k-3"), JPEG, NOW + 2)).toEqual(PAUSED);
    expect(await addClientReply(services, stale, reply("r-1", "k-1"), NOW + 2)).toEqual(PAUSED);
    expect(
      await editClientComment(services, stale, "k-1", posted.value.editKey, "Changed", NOW + 2),
    ).toEqual(PAUSED);
    expect(await captureForClient(services, stale, 1024, capture, NOW + 2)).toEqual(PAUSED);
    const rows = await services.store.comments(stale.id, { includePending: true });
    expect(rows.map((row) => [row.item.id, row.item.body])).toEqual([["k-1", "From the client"]]);
    expect(await services.store.snapshots(stale.id, { includePending: true })).toHaveLength(
      STATE.snapshots.length,
    );
    expect(await services.store.replies(stale.id)).toEqual([]);
    expect((await services.store.blobSizes(stale.id)).map((blob) => blob.key)).not.toContainEqual(
      expect.stringMatching(/^(crop|snapshot):/),
    );
  });

  it("answers review-closed for a closed window that isn't paused", async () => {
    const { services, guestShare } = await setup();
    const late = NOW + 72 * HOUR;
    const share = await guestShare(late);
    expect(await addClientReply(services, share, reply("r-1", "k-1"), late)).toEqual(CLOSED);
  });
});
