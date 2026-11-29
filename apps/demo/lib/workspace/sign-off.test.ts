import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { JPEG, STATE } from "@/test/share-fixture";
import {
  addFolder,
  memberSeat,
  NOW,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
} from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend, type BlobBackend } from "../share/blob-backend";
import { createMemoryStore } from "../share/memory-store";
import { createPostgresStore } from "../share/postgres-store";
import type { ShareServices } from "../share/server";
import {
  addClientComment,
  addClientReply,
  captureForClient,
  clientShare,
  clientView,
  createShare,
  editClientComment,
  revokeShare,
  signOffReview,
} from "../share/service";
import { createProject, getProject, trashProject } from "./projects";
import {
  attachShare,
  changeShareSettings,
  extendReview,
  reopenReview,
  setCommentsPaused,
  signOffHistory,
} from "./share-links";

const HOUR = 60 * 60 * 1000;
const SIGNED_OFF = { ok: false, status: 403, error: "signed-off" };

/** A workspace with a live project `p1` whose link was made at `NOW` (72 hours). */
async function setup() {
  const fixture = await twoWorkspaces();
  const { db, a } = fixture;
  await addFolder(db, a.workspaceId);
  await createProject(db, a.workspaceId, URL_PROJECT("p1"), NOW);
  const services: ShareServices = { store: createPostgresStore(db), blobs: inlineBackend };
  const actor = { userId: a.userId, workspaceId: a.workspaceId };
  /** A new link for `p1` (the team's `STATE` comment on it), as the Share window makes one. */
  const link = async (at = NOW) => {
    const created = await createShare(services, { ...STATE, replies: [] }, at);
    const { shareId, token, ownerKey } = created;
    await db.transaction((tx) =>
      attachShare(tx, a.workspaceId, "p1", { shareId, token, ownerKey }, at, TEST_AUTH_SECRET),
    );
    /** The link as a guest's request finds it at `when`. */
    const guestShare = async (when = at) => {
      const share = await clientShare(services.store, token, when);
      if (!share) throw new Error("no share");
      return share;
    };
    return { ...created, guestShare };
  };
  const first = await link();
  return { ...fixture, services, actor, link, ...first };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const comment = (id: string) => ({ id, x: 5, y: 5, body: "From the client", author: "Cleo" });
const cropped = (id: string) => ({
  ...comment(id),
  crop: { rect: { x: 0, y: 0, width: 4, height: 4 } },
});
const reply = (id: string, commentId: string) => ({ id, commentId, body: "Yes", author: "Cleo" });
const capture = (_url: URL, width: number) =>
  Promise.resolve({ body: JPEG, contentType: "image/jpeg", width, height: 900, scale: 1 });

/** A Finish by Ana, with a new id for each press unless `id` says which. */
async function finish(
  { services, guestShare }: Pick<Setup, "services" | "guestShare">,
  { id = randomUUID(), at = NOW + HOUR, name = "Ana", note = null as string | null } = {},
) {
  return signOffReview(services, await guestShare(at), { id, name, note }, at);
}

async function auditRows(db: Database) {
  const { rows } = await db.query<{
    action: string;
    actor_user_id: string | null;
    target_type: string;
    meta: Record<string, unknown>;
  }>("SELECT action, actor_user_id, target_type, meta FROM audit_log ORDER BY id");
  return rows;
}

async function signOffRows(db: Database) {
  const { rows } = await db.query<{ id: string }>("SELECT id FROM review_signoffs ORDER BY id");
  return rows.map((row) => row.id);
}

describe("Finish review", () => {
  it("counts the link's visible client comments, any status, never pending or the team's", async () => {
    const setup_ = await setup();
    const { services, guestShare, shareId, db } = setup_;
    const share = await guestShare();
    for (const id of ["k-1", "k-2", "k-3"]) {
      expect(await addClientComment(services, share, comment(id), null, NOW + 1)).toMatchObject({
        ok: true,
      });
    }
    await services.store.setClientCommentStatus(shareId, "k-2", {
      status: "resolved",
      resolvedAt: NOW + 2,
      updatedAt: NOW + 2,
    });
    // A guest's reply, and a comment whose crop is still uploading: neither counts.
    await addClientReply(services, share, reply("r-1", "k-1"), NOW + 3);
    await services.store.insertComment(
      shareId,
      { ...cropped("k-4"), status: "active", createdAt: NOW, updatedAt: NOW },
      "client",
      { claim: "c", cropKey: "crop:k-4:c" },
    );
    const signed = await finish(setup_, { note: "Looks great, ship it." });
    expect(signed).toEqual({
      ok: true,
      value: {
        status: 201,
        signOff: {
          name: "Ana",
          at: NOW + HOUR,
          note: "Looks great, ship it.",
          commentCount: 3,
          openCount: 2,
        },
      },
    });
    expect(await signOffRows(db)).toHaveLength(1);
  });

  it("closes the link for every guest: no comment, reply, edit or capture", async () => {
    const setup_ = await setup();
    const { services, guestShare } = setup_;
    const share = await guestShare();
    const posted = await addClientComment(services, share, comment("k-1"), null, NOW + 1);
    if (!posted.ok) throw new Error("not posted");
    await finish(setup_);
    const finished = await guestShare(NOW + HOUR + 1);
    const at = NOW + HOUR + 1;
    expect(await addClientComment(services, finished, comment("k-2"), null, at)).toEqual(
      SIGNED_OFF,
    );
    expect(await addClientReply(services, finished, reply("r-1", "k-1"), at)).toEqual(SIGNED_OFF);
    expect(
      await editClientComment(services, finished, "k-1", posted.value.editKey, "New", at),
    ).toEqual(SIGNED_OFF);
    expect(await captureForClient(services, finished, 1280, capture, at)).toEqual(SIGNED_OFF);
    // A request that read the link before the Finish is refused under the lock all the same.
    expect(await addClientComment(services, share, comment("k-3"), null, at)).toEqual(SIGNED_OFF);
  });

  it("never shows a comment whose crop was still uploading when another guest finished", async () => {
    const setup_ = await setup();
    const { services, guestShare } = setup_;
    const share = await guestShare();
    // Another guest's Finish commits while the crop is stored: after the claim, before the confirm.
    const finishingBackend: BlobBackend = {
      ...inlineBackend,
      async save(shareId, key, bytes, contentType, signal) {
        await finish(setup_);
        return inlineBackend.save(shareId, key, bytes, contentType, signal);
      },
    };
    const uploading = { store: services.store, blobs: finishingBackend };
    expect(await addClientComment(uploading, share, cropped("k-1"), JPEG, NOW + 2)).toEqual(
      SIGNED_OFF,
    );
    const rows = await services.store.comments(share.id, { includePending: true });
    expect(rows.map((row) => row.item.id)).not.toContain("k-1");
    // The pending comment wasn't counted either.
    expect((await guestShare()).signOff).toMatchObject({ commentCount: 0 });
  });

  it("tells guests who finished, when and the counts, never the sign-off's id", async () => {
    const setup_ = await setup();
    const id = randomUUID();
    await finish(setup_, { id });
    const view = await clientView(setup_.services.store, await setup_.guestShare(), "token");
    expect(view.signOff).toEqual({ name: "Ana", at: NOW + HOUR, commentCount: 0, openCount: 0 });
    expect(JSON.stringify(view)).not.toContain(id);
  });

  it("is allowed after the window has closed and while comments are paused (D19)", async () => {
    const late = await setup();
    expect(await finish(late, { at: NOW + 100 * HOUR })).toMatchObject({
      ok: true,
      value: { status: 201 },
    });
    const paused = await setup();
    await setCommentsPaused(paused.db, paused.actor, "p1", true, NOW);
    expect(await finish(paused)).toMatchObject({ ok: true, value: { status: 201 } });
  });

  it("answers a retry of the same press 200, once, without a second row or audit entry", async () => {
    const setup_ = await setup();
    const id = randomUUID();
    const first = await finish(setup_, { id });
    const again = await finish(setup_, { id, at: NOW + 2 * HOUR, name: "Someone else" });
    if (!first.ok) throw new Error("not signed");
    expect(again).toEqual({ ok: true, value: { status: 200, signOff: first.value.signOff } });
    expect(await signOffRows(setup_.db)).toEqual([id]);
    expect((await auditRows(setup_.db)).map((row) => row.action)).toEqual(["share.signed_off"]);
  });

  it("refuses a second Finish with 409, answering the sign-off that's open", async () => {
    const setup_ = await setup();
    await finish(setup_, { note: "Done" });
    expect(await finish(setup_, { name: "Ben" })).toEqual({
      ok: false,
      status: 409,
      error: "signed-off",
      signOff: { name: "Ana", at: NOW + HOUR, note: "Done", commentCount: 0, openCount: 0 },
    });
  });

  it("refuses an id once its sign-off is reopened, and one from another link", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    const id = randomUUID();
    await finish(setup_, { id });
    expect(await reopenReview(db, actor, "p1", undefined, NOW + 2 * HOUR)).toMatchObject({
      ok: true,
    });
    expect(await finish(setup_, { id, at: NOW + 3 * HOUR })).toEqual({
      ok: false,
      status: 409,
      error: "signed-off",
      signOff: null,
    });
    // The same id on another workspace's link.
    const { b } = setup_;
    await addFolder(db, b.workspaceId);
    await createProject(db, b.workspaceId, URL_PROJECT("q1"), NOW);
    const other = await createShare(setup_.services, { ...STATE, replies: [] }, NOW);
    await db.transaction((tx) =>
      attachShare(
        tx,
        b.workspaceId,
        "q1",
        { shareId: other.shareId, token: other.token, ownerKey: other.ownerKey },
        NOW,
        TEST_AUTH_SECRET,
      ),
    );
    const otherShare = await clientShare(setup_.services.store, other.token, NOW + HOUR);
    if (!otherShare) throw new Error("no share");
    const elsewhere = await signOffReview(
      setup_.services,
      otherShare,
      { id, name: "Ana", note: null },
      NOW + HOUR,
    );
    expect(elsewhere).toEqual({ ok: false, status: 409, error: "signed-off", signOff: null });
    expect(await signOffRows(db)).toEqual([id]);
  });

  it("refuses an id that's still open on another link, leaving both as they were", async () => {
    const setup_ = await setup();
    const { db, b, services } = setup_;
    const id = randomUUID();
    await finish(setup_, { id });
    await addFolder(db, b.workspaceId);
    await createProject(db, b.workspaceId, URL_PROJECT("q1"), NOW);
    const other = await createShare(services, { ...STATE, replies: [] }, NOW);
    const proof = { shareId: other.shareId, token: other.token, ownerKey: other.ownerKey };
    await db.transaction((tx) =>
      attachShare(tx, b.workspaceId, "q1", proof, NOW, TEST_AUTH_SECRET),
    );
    const otherShare = await clientShare(services.store, other.token, NOW + HOUR);
    if (!otherShare) throw new Error("no share");
    const input = { id, name: "Ana", note: null };
    expect(await signOffReview(services, otherShare, input, NOW + HOUR)).toEqual({
      ok: false,
      status: 409,
      error: "signed-off",
      signOff: null,
    });
    expect((await clientShare(services.store, other.token, NOW + HOUR))?.signOff).toBeUndefined();
    expect((await setup_.guestShare())?.signOff).toMatchObject({ id, name: "Ana" });
  });

  it("answers 404 on an anonymous link, which has no team to tell", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, STATE, NOW);
    const share = await clientShare(services.store, created.token, NOW);
    if (!share) throw new Error("no share");
    const input = { id: randomUUID(), name: "Ana", note: null };
    expect(await signOffReview(services, share, input, NOW)).toEqual({
      ok: false,
      status: 404,
      error: "not-found",
    });
    // In Postgres too, where an anonymous share has no workspace.
    const { db } = await twoWorkspaces();
    const pg: ShareServices = { store: createPostgresStore(db), blobs: inlineBackend };
    const anonymous = await createShare(pg, STATE, NOW);
    expect(await pg.store.signOff(anonymous.shareId, input, NOW)).toEqual({ kind: "missing" });
    expect(await signOffRows(db)).toEqual([]);
  });

  it("audits the Finish with no actor, on the project, never the name or the note", async () => {
    const setup_ = await setup();
    await finish(setup_, { name: "Ana Secret", note: "Private words" });
    const rows = await auditRows(setup_.db);
    expect(rows).toEqual([
      {
        action: "share.signed_off",
        actor_user_id: null,
        target_type: "project",
        meta: { fields: ["signOff"] },
      },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Ana Secret|Private words/);
  });

  it("writes neither the sign-off nor its audit entry when either fails", async () => {
    const setup_ = await setup();
    const { db, services, shareId } = setup_;
    // The insert fails (a name the route would have refused): no audit entry.
    await expect(
      services.store.signOff(shareId, { id: randomUUID(), name: "a".repeat(81), note: null }, NOW),
    ).rejects.toThrow();
    expect(await auditRows(db)).toEqual([]);
    // The audit entry fails: the sign-off goes with it.
    await db.query(
      "ALTER TABLE audit_log ADD CONSTRAINT no_sign_offs CHECK (action <> 'share.signed_off')",
    );
    await expect(finish(setup_)).rejects.toThrow();
    expect(await signOffRows(db)).toEqual([]);
    expect((await setup_.guestShare()).signOff).toBeUndefined();
  });
});

describe("Reopen", () => {
  it("reopens a finished review whose window is still open, without an extension", async () => {
    const setup_ = await setup();
    const { db, actor, services, guestShare } = setup_;
    await finish(setup_);
    const reopened = await reopenReview(db, actor, "p1", undefined, NOW + 2 * HOUR);
    expect(reopened).toEqual({
      ok: true,
      value: {
        reviewWindowHours: 72,
        reviewEndsAt: NOW + 72 * HOUR,
        extendedUntil: null,
        commentsPausedAt: null,
        signOff: null,
        closure: "open",
        resumed: false,
      },
    });
    const share = await guestShare(NOW + 2 * HOUR);
    expect(share.signOff).toBeUndefined();
    expect(
      await addClientComment(services, share, comment("k-1"), null, NOW + 2 * HOUR),
    ).toMatchObject({ ok: true });
    expect((await auditRows(db)).at(-1)).toMatchObject({
      action: "share.review_reopened",
      actor_user_id: actor.userId,
      meta: { fields: ["signOff"] },
    });
  });

  it("asks for an extension once the window has closed too, and takes one", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    await finish(setup_);
    const late = NOW + 100 * HOUR;
    expect(await reopenReview(db, actor, "p1", undefined, late)).toEqual({
      ok: false,
      reason: "needs-extension",
    });
    expect((await setup_.guestShare(late)).signOff).toBeDefined();
    const reopened = await reopenReview(db, actor, "p1", "72h", late);
    expect(reopened).toMatchObject({
      ok: true,
      value: { reviewEndsAt: late + 72 * HOUR, extendedUntil: late + 72 * HOUR, closure: "open" },
    });
    expect((await auditRows(db)).at(-1)).toMatchObject({
      action: "share.review_reopened",
      meta: { fields: ["signOff", "reviewEndsAt"], extendBy: "72h" },
    });
  });

  it("resumes paused comments in the same step, with one audit entry", async () => {
    const setup_ = await setup();
    const { db, actor, services, guestShare } = setup_;
    await setCommentsPaused(db, actor, "p1", true, NOW);
    await finish(setup_);
    const before = (await auditRows(db)).length;
    const reopened = await reopenReview(db, actor, "p1", undefined, NOW + 2 * HOUR);
    // It says it resumed: the tab that asked may never have seen the pause.
    expect(reopened).toMatchObject({
      ok: true,
      value: { commentsPausedAt: null, signOff: null, closure: "open", resumed: true },
    });
    const rows = await auditRows(db);
    expect(rows.slice(before)).toEqual([
      {
        action: "share.review_reopened",
        actor_user_id: actor.userId,
        target_type: "project",
        meta: { fields: ["signOff", "commentsPaused"] },
      },
    ]);
    const share = await guestShare(NOW + 2 * HOUR);
    expect(share.commentsPausedAt).toBeUndefined();
    expect(
      await addClientComment(services, share, comment("k-1"), null, NOW + 2 * HOUR),
    ).toMatchObject({ ok: true });
  });

  it("answers not-signed-off when nobody has finished, or someone reopened first", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    expect(await reopenReview(db, actor, "p1", undefined, NOW)).toEqual({
      ok: false,
      reason: "not-signed-off",
    });
    await finish(setup_);
    await reopenReview(db, actor, "p1", undefined, NOW + 2 * HOUR);
    expect(await reopenReview(db, actor, "p1", undefined, NOW + 2 * HOUR)).toEqual({
      ok: false,
      reason: "not-signed-off",
    });
  });

  it("ignores an extension on a link without a limit", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    await changeShareSettings(db, actor, "p1", { reviewWindow: "none" }, NOW);
    await finish(setup_);
    expect(await reopenReview(db, actor, "p1", "7d", NOW + 2 * HOUR)).toMatchObject({
      ok: true,
      value: { reviewEndsAt: null, extendedUntil: null, closure: "open" },
    });
  });

  it("is 404 for a project without a link, or in the trash", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    await createProject(db, actor.workspaceId, URL_PROJECT("p2"), NOW);
    expect(await reopenReview(db, actor, "p2", undefined, NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
    await finish(setup_);
    await trashProject(db, actor.workspaceId, "p1", NOW);
    expect(await reopenReview(db, actor, "p1", undefined, NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("Pause and Extend on a finished review", () => {
  it("refuses to pause a finished review (409 signed-off), and always resumes", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    await finish(setup_);
    expect(await setCommentsPaused(db, actor, "p1", true, NOW + 2 * HOUR)).toEqual({
      ok: false,
      reason: "signed-off",
    });
    expect(await setCommentsPaused(db, actor, "p1", false, NOW + 2 * HOUR)).toMatchObject({
      ok: true,
      value: { commentsPausedAt: null, closure: "signed-off" },
    });
    // Paused before the Finish: resuming still works, and the review stays finished.
    const paused = await setup();
    await setCommentsPaused(paused.db, paused.actor, "p1", true, NOW);
    await finish(paused);
    expect(await setCommentsPaused(paused.db, paused.actor, "p1", true, NOW + HOUR)).toEqual({
      ok: false,
      reason: "signed-off",
    });
    expect(
      await setCommentsPaused(paused.db, paused.actor, "p1", false, NOW + 2 * HOUR),
    ).toMatchObject({ ok: true, value: { commentsPausedAt: null, closure: "signed-off" } });
  });

  it("extends the window but leaves the review finished", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    await finish(setup_);
    expect(await extendReview(db, actor, "p1", "7d", NOW + 2 * HOUR)).toMatchObject({
      ok: true,
      value: { closure: "signed-off", signOff: { name: "Ana" } },
    });
    expect((await setup_.guestShare()).signOff).toMatchObject({ name: "Ana" });
  });
});

describe("Sign-off history", () => {
  it("is empty without any, also on a project without a link, and null for a trashed one", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    expect(await signOffHistory(db, actor.workspaceId, "p1")).toEqual([]);
    await createProject(db, actor.workspaceId, URL_PROJECT("p2"), NOW);
    expect(await signOffHistory(db, actor.workspaceId, "p2")).toEqual([]);
    await trashProject(db, actor.workspaceId, "p2", NOW);
    expect(await signOffHistory(db, actor.workspaceId, "p2")).toBeNull();
    expect(await signOffHistory(db, setup_.b.workspaceId, "p1")).toBeNull();
  });

  it("counts and lists sign-offs of a revoked earlier link, never the open one", async () => {
    const setup_ = await setup();
    const { db, actor, services, link } = setup_;
    const member = await memberSeat(db, actor.workspaceId, ["review_links"], "Mia Member");
    const memberActor = { userId: member.userId, workspaceId: actor.workspaceId };
    // On the first link: finished, reopened by Mia, finished again, then the link is revoked.
    const reopenedId = randomUUID();
    await finish(setup_, { id: reopenedId, at: NOW + HOUR });
    await reopenReview(db, memberActor, "p1", undefined, NOW + 2 * HOUR);
    const leftOpenId = randomUUID();
    await finish(setup_, { id: leftOpenId, at: NOW + 3 * HOUR });
    await revokeShare(services, { id: setup_.shareId });
    // A new link, finished: that's the open one.
    const second = await link(NOW + 4 * HOUR);
    const openId = randomUUID();
    await finish({ services, guestShare: second.guestShare }, { id: openId, at: NOW + 5 * HOUR });
    const project = await getProject(db, actor.workspaceId, "p1");
    expect(project?.share).toMatchObject({
      signOff: { id: openId, name: "Ana", at: NOW + 5 * HOUR },
      signOffCount: 3,
    });
    expect(await signOffHistory(db, actor.workspaceId, "p1")).toEqual([
      {
        id: leftOpenId,
        name: "Ana",
        at: NOW + 3 * HOUR,
        note: null,
        commentCount: 0,
        openCount: 0,
        reopenedAt: null,
        reopenedBy: null,
        currentLink: false,
      },
      {
        id: reopenedId,
        name: "Ana",
        at: NOW + HOUR,
        note: null,
        commentCount: 0,
        openCount: 0,
        reopenedAt: NOW + 2 * HOUR,
        reopenedBy: "Mia Member",
        currentLink: false,
      },
    ]);
    // Reopened on the current link, it joins the history, by who reopened it.
    await reopenReview(db, actor, "p1", undefined, NOW + 6 * HOUR);
    const history = await signOffHistory(db, actor.workspaceId, "p1");
    expect(history?.[0]).toMatchObject({
      id: openId,
      currentLink: true,
      reopenedAt: NOW + 6 * HOUR,
    });
    expect(history?.[0]?.reopenedBy).toMatch(/^owner-\d+@acme\.test$/);
    expect((await getProject(db, actor.workspaceId, "p1"))?.share).toMatchObject({
      signOff: null,
      signOffCount: 3,
    });
  });

  it("names who reopened it only while they're a member, and lists at most 5", async () => {
    const setup_ = await setup();
    const { db, actor } = setup_;
    const member = await memberSeat(db, actor.workspaceId, ["review_links"], "Mia Member");
    const memberActor = { userId: member.userId, workspaceId: actor.workspaceId };
    for (let index = 0; index < 6; index += 1) {
      await finish(setup_, { at: NOW + (2 * index + 1) * HOUR });
      await reopenReview(db, memberActor, "p1", undefined, NOW + (2 * index + 2) * HOUR);
    }
    await db.query("DELETE FROM memberships WHERE user_id = $1", [member.userId]);
    const history = await signOffHistory(db, actor.workspaceId, "p1");
    expect(history).toHaveLength(5);
    expect(history?.map((entry) => entry.at)).toEqual(
      [11, 9, 7, 5, 3].map((hours) => NOW + hours * HOUR),
    );
    expect(history?.every((entry) => entry.reopenedBy === null)).toBe(true);
    expect((await getProject(db, actor.workspaceId, "p1"))?.share?.signOffCount).toBe(6);
  });
});
