import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import {
  COMMENT,
  JPEG,
  PNG,
  RECORD,
  REPLY,
  REPLY_CAPS,
  SNAPSHOT,
  STATE,
} from "@/test/share-fixture";
import { storeBefore035 } from "@/test/legacy-share-store";
import { adaptPglite, migratedPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { ReactionId } from "../reactions/reaction-set";
import { toShareState } from "../share-client/share-state";
import { parseData } from "../store/persist";
import { SQUINT_BRAND } from "./brand";
import { digest } from "./digest";
import { linkTargetKey } from "./link-reaction-summaries";
import { projectSchema } from "./schemas";
import { createMemoryStore } from "./memory-store";
import { MIGRATIONS, migrate, type Queryable } from "./migrate";
import { createPostgresStore } from "./postgres-store";
import { shareExpiresAt } from "./retention";
import { inlineBackend, type BlobBackend } from "./blob-backend";
import type { ShareServices } from "./server";
import {
  addClientComment,
  captureForClient,
  expireStalePending,
  PENDING_STALE_MS,
  pullChanges,
  readBlob,
} from "./service";
import type { ShareStore } from "./store";
import type { LinkReactionTarget } from "./types";

const adapt = adaptPglite;

/** The hash of a client's edit key (any sha256 hex), and of another key. */
const KEY_HASH = "0f".repeat(32);
const OTHER_HASH = "1e".repeat(32);
/** The workspace resolving a client's comment at 4 000, and reopening it at 4 500. */
const RESOLVE = { status: "resolved", resolvedAt: 4_000, updatedAt: 4_000 } as const;
const REOPEN = { status: "active", resolvedAt: null, updatedAt: 4_500 } as const;

/** Stored blobs, with each per-claim crop key's random nonce masked as `<claim>`. */
async function storedBlobs(store: ShareStore) {
  const sizes = await store.blobSizes(RECORD.id);
  return sizes.map(({ key, size }) => ({
    key: key.replace(/^(crop:[^:]+):.+$/, "$1:<claim>"),
    size,
  }));
}

const stores: Array<[string, () => Promise<ShareStore>]> = [
  ["memory", () => Promise.resolve(createMemoryStore())],
  ["postgres", async () => createPostgresStore(await migratedPglite())],
];

describe.each(stores)("%s share store", (_name, make) => {
  it("creates, finds by id and token hash, and updates the project", async () => {
    const store = await make();
    await store.create(RECORD);
    expect(await store.byId(RECORD.id)).toEqual(RECORD);
    expect(await store.byTokenHash(RECORD.tokenHash)).toEqual(RECORD);
    expect(await store.byTokenHash("c".repeat(64))).toBeNull();
    expect(await store.exists(RECORD.id)).toBe(true);
    expect(await store.exists("no-such-share")).toBe(false);
    const project = { name: "Renamed", source: RECORD.project.source };
    await store.setProject(RECORD.id, project, 9, 12);
    expect(await store.byId(RECORD.id)).toMatchObject({ project, updatedAt: 9, expiresAt: 12 });
  });

  it("reads a new share as neither extended nor paused, and writes under its review lock", async () => {
    const store = await make();
    await store.create(RECORD);
    const share = await store.byId(RECORD.id);
    expect(share).not.toHaveProperty("extendedUntil");
    expect(share).not.toHaveProperty("commentsPausedAt");
    const inserted = await store.withReviewLock(RECORD.id, async (current, locked) => {
      // Postgres reads the row as it stands; the memory store has nothing newer to say.
      expect(current === null || current.id === RECORD.id).toBe(true);
      return locked.insertComment(RECORD.id, COMMENT, "client");
    });
    expect(inserted).toBe(true);
    expect((await store.comments(RECORD.id)).map((row) => row.item.id)).toEqual([COMMENT.id]);
  });

  it("reads a new share without a sign-off, and never signs off an anonymous one", async () => {
    const store = await make();
    await store.create(RECORD);
    expect(await store.byId(RECORD.id)).not.toHaveProperty("signOff");
    const input = { id: "00000000-0000-4000-8000-000000000001", name: "Ana", note: null };
    expect(await store.signOff(RECORD.id, input, 5)).toEqual({ kind: "missing" });
    expect(await store.signOff("no-such-share", input, 5)).toEqual({ kind: "missing" });
    expect(await store.byTokenHash(RECORD.tokenHash)).not.toHaveProperty("signOff");
    const signedOff = await store.withReviewLock(RECORD.id, (current) =>
      Promise.resolve(current?.signOff),
    );
    expect(signedOff).toBeUndefined();
  });

  it.each([24, 72, 168, null])("keeps a review window of %s hours", async (hours) => {
    const store = await make();
    await store.create({ ...RECORD, reviewWindowHours: hours });
    expect(await store.byId(RECORD.id)).toMatchObject({ reviewWindowHours: hours });
    expect(await store.byTokenHash(RECORD.tokenHash)).toMatchObject({ reviewWindowHours: hours });
    // A push leaves it as it was.
    await store.setProject(RECORD.id, RECORD.project, 9, 12);
    expect(await store.byId(RECORD.id)).toMatchObject({ reviewWindowHours: hours });
  });

  it("lists shares expired by `now`, soonest first, up to the limit", async () => {
    const store = await make();
    /** 2026-10-27T00:00:00Z: real epoch ms, as `Date.now()` gives. */
    const NOW = Date.UTC(2026, 9, 27);
    const DAY = 86_400_000;
    const shares: Array<[string, number]> = [
      ["later", NOW + 1],
      ["edge", NOW],
      ["first", NOW - 10 * DAY],
      ["second", NOW - 5 * DAY],
      ["next-month", NOW + 30 * DAY],
    ];
    for (const [index, [id, expiresAt]] of shares.entries()) {
      await store.create({
        ...RECORD,
        id,
        tokenHash: String(index).repeat(64),
        createdAt: NOW - DAY,
        expiresAt,
      });
    }
    expect(await store.expiredIds(NOW, 2)).toEqual(["first", "second"]);
    expect(await store.expiredIds(NOW, 100)).toEqual(["first", "second", "edge"]);
    // A push moves the date, and the query with it.
    await store.setProject("later", RECORD.project, NOW, NOW - DAY);
    expect(await store.expiredIds(NOW, 100)).toEqual(["first", "second", "later", "edge"]);
    await store.remove("first");
    expect(await store.expiredIds(NOW, 1)).toEqual(["second"]);
  });

  it("keeps origin and seq when an upsert replaces a row, and refuses taken ids on insert", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertSnapshot(RECORD.id, SNAPSHOT, "owner");
    expect(await store.insertComment(RECORD.id, COMMENT, "owner")).toBe(true);
    expect(await store.insertComment(RECORD.id, COMMENT, "client")).toBe(false);
    const [before] = await store.comments(RECORD.id);
    await store.upsertComment(RECORD.id, { ...COMMENT, status: "resolved" }, "client");
    const [after] = await store.comments(RECORD.id);
    expect(after).toEqual({
      item: { ...COMMENT, status: "resolved" },
      origin: "owner",
      seq: before?.seq,
    });
    const [snapshot] = await store.snapshots(RECORD.id);
    expect(snapshot?.seq).toBeLessThan(after?.seq ?? 0);
  });

  it("lets an owner's push move a client's comment to another page and place, and change nothing else", async () => {
    const store = await make();
    await store.create(RECORD);
    const posted = { ...COMMENT, pageId: "page-1" };
    expect(await store.insertComment(RECORD.id, posted, "client", undefined, KEY_HASH)).toBe(true);
    const [before] = await store.comments(RECORD.id);
    // A stale tab's copy: other words, another name, resolved, and moved (page 2, x 90, D45).
    await store.upsertComment(
      RECORD.id,
      {
        ...posted,
        body: "Old words",
        author: "Someone",
        x: 90,
        status: "resolved",
        resolvedAt: 9_000,
        updatedAt: 9_000,
        pageId: "page-2",
      },
      "owner",
    );
    expect(await store.comments(RECORD.id)).toEqual([
      {
        item: { ...posted, x: 90, updatedAt: 9_000, pageId: "page-2" },
        origin: "client",
        seq: before?.seq,
      },
    ]);
    // Without a page, it stays on its page.
    const { pageId: _page, ...pageless } = posted;
    await store.upsertComment(RECORD.id, pageless, "owner");
    expect((await store.comments(RECORD.id))[0]?.item.pageId).toBe("page-2");
    // The key still opens it: the push didn't touch it.
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "Mine", 5_000)).toEqual(
      expect.objectContaining({ body: "Mine", pageId: "page-2" }),
    );
  });

  it("lets an owner's push set and clear a client's comment's priority, and keep the rest (D26)", async () => {
    const store = await make();
    await store.create(RECORD);
    const posted = { ...COMMENT, pageId: "page-1", priority: "nit" as const };
    await store.insertComment(RECORD.id, posted, "client", undefined, KEY_HASH);
    const [before] = await store.comments(RECORD.id);
    const { priority: _nit, ...unmarked } = posted;
    // A stale tab's words change nothing; its place and priority are the team's.
    await store.upsertComment(
      RECORD.id,
      { ...unmarked, body: "Old words", x: 90, priority: "must" },
      "owner",
    );
    expect(await store.comments(RECORD.id)).toEqual([
      { item: { ...posted, x: 90, priority: "must" }, origin: "client", seq: before?.seq },
    ]);
    // A push without one clears it; without a page, the pin stays where it was.
    const { pageId: _page, ...pageless } = unmarked;
    await store.upsertComment(RECORD.id, pageless, "owner");
    expect((await store.comments(RECORD.id))[0]?.item).toEqual(unmarked);
    // The guest's edit keeps the team's priority as it is.
    await store.upsertComment(RECORD.id, { ...unmarked, priority: "should" }, "owner");
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "Mine", 5_000)).toEqual(
      expect.objectContaining({ body: "Mine", priority: "should" }),
    );
  });

  it("puts the team's marker on a client's crop once the pin moved, keeping its region (D43, D45)", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertComment(RECORD.id, COMMENT, "client", undefined, KEY_HASH);
    const pin = { x: 128, y: 160 };
    const region = { x: 1, y: 1, width: 9, height: 9 };
    // A push carrying another region changes only where the marker is.
    await store.upsertComment(
      RECORD.id,
      { ...COMMENT, x: 40, y: 50, updatedAt: 6_000, crop: { rect: region, pin } },
      "owner",
    );
    expect((await store.comments(RECORD.id))[0]?.item).toEqual({
      ...COMMENT,
      x: 40,
      y: 50,
      updatedAt: 6_000,
      crop: { rect: COMMENT.crop?.rect, pin },
    });
    // A stale push without the marker, or an older one, keeps it and the later time.
    await store.upsertComment(RECORD.id, { ...COMMENT, x: 40, y: 50 }, "owner");
    expect((await store.comments(RECORD.id))[0]?.item).toMatchObject({
      updatedAt: 6_000,
      crop: { rect: COMMENT.crop?.rect, pin },
    });
    // A client's comment posted without a crop never gets one from a push.
    const { crop: _crop, ...bare } = COMMENT;
    await store.insertComment(RECORD.id, { ...bare, id: "bare" }, "client");
    await store.upsertComment(
      RECORD.id,
      { ...COMMENT, id: "bare", crop: { rect: region, pin } },
      "owner",
    );
    expect((await store.comments(RECORD.id))[1]?.item).not.toHaveProperty("crop");
  });

  it("takes an owner's comment's priority from each push, as the rest of it", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, { ...COMMENT, priority: "must" }, "owner");
    expect((await store.comments(RECORD.id))[0]?.item.priority).toBe("must");
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    expect((await store.comments(RECORD.id))[0]?.item).toEqual(COMMENT);
  });

  it("keeps a client's browser details beside the comment, through an owner's push", async () => {
    const store = await make();
    await store.create(RECORD);
    const clientInfo = { userAgent: "Mozilla/5.0", viewport: { width: 390, height: 844 }, dpr: 3 };
    await store.insertComment(RECORD.id, COMMENT, "client", undefined, KEY_HASH, clientInfo);
    await store.insertComment(RECORD.id, { ...COMMENT, id: "plain" }, "client");
    await store.upsertComment(RECORD.id, { ...COMMENT, pageId: "page-2" }, "owner");
    const [posted, plain] = await store.comments(RECORD.id);
    expect(posted?.clientInfo).toEqual(clientInfo);
    expect(posted?.item).not.toHaveProperty("clientInfo");
    expect(plain).not.toHaveProperty("clientInfo");
  });

  it("edits a client's words only with the hash of their key, while active", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertComment(RECORD.id, COMMENT, "client", undefined, KEY_HASH);
    await store.insertComment(RECORD.id, { ...COMMENT, id: "no-key" }, "client");
    await store.insertComment(
      RECORD.id,
      { ...COMMENT, id: "owners" },
      "owner",
      undefined,
      KEY_HASH,
    );
    const [before] = await store.comments(RECORD.id);
    expect(before).not.toHaveProperty("editSeq");

    for (const [id, hash] of [
      [COMMENT.id, OTHER_HASH],
      ["no-key", KEY_HASH],
      ["owners", KEY_HASH],
      ["unknown", KEY_HASH],
    ] as const) {
      expect(await store.editClientComment(RECORD.id, id, hash, "Nope", 3_000), id).toBe("missing");
    }
    expect(await store.editClientComment("other-share", COMMENT.id, KEY_HASH, "Nope", 3_000)).toBe(
      "missing",
    );

    const edited = await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "New", 3_000);
    expect(edited).toEqual({ ...COMMENT, body: "New", editedAt: 3_000, updatedAt: 3_000 });
    const [after] = await store.comments(RECORD.id);
    expect(after?.item).toEqual(edited);
    // Its place in the owner's deletes stays; the edit takes a later number of its own.
    expect(after?.seq).toBe(before?.seq);
    const last = Math.max(...(await store.comments(RECORD.id)).map((row) => row.seq));
    expect(after?.editSeq).toBeGreaterThan(last);
    // The hash is never read back.
    expect(JSON.stringify(await store.comments(RECORD.id))).not.toContain(KEY_HASH);

    expect(await store.setClientCommentStatus(RECORD.id, COMMENT.id, RESOLVE)).toBe(true);
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "Late", 5_000)).toBe(
      "locked",
    );
    // A wrong key on a resolved comment still says nothing about it.
    expect(await store.editClientComment(RECORD.id, COMMENT.id, OTHER_HASH, "Late", 5_000)).toBe(
      "missing",
    );
    expect((await store.comments(RECORD.id))[0]?.item).toMatchObject({
      body: "New",
      status: "resolved",
      resolvedAt: 4_000,
      updatedAt: 4_000,
    });

    expect(await store.setClientCommentStatus(RECORD.id, COMMENT.id, REOPEN)).toBe(true);
    const reopened = (await store.comments(RECORD.id))[0]?.item;
    expect(reopened).toMatchObject({ status: "active", updatedAt: 4_500 });
    expect(reopened).not.toHaveProperty("resolvedAt");
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "Again", 6_000)).toEqual(
      expect.objectContaining({ body: "Again", status: "active", editedAt: 6_000 }),
    );
  });

  it("resolves and reopens only a client's visible comment on the server", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertComment(RECORD.id, COMMENT, "owner");
    await store.insertComment(RECORD.id, { ...COMMENT, id: "pending" }, "client", {
      claim: "n1",
      cropKey: "crop:pending:n1",
    });
    expect(await store.setClientCommentStatus(RECORD.id, COMMENT.id, RESOLVE)).toBe(false);
    expect(await store.setClientCommentStatus(RECORD.id, "pending", RESOLVE)).toBe(false);
    expect(await store.setClientCommentStatus(RECORD.id, "unknown", RESOLVE)).toBe(false);
    expect((await store.comments(RECORD.id))[0]?.item.status).toBe("active");
  });

  it("can't edit a comment still being posted, and forgets its key with it", async () => {
    const store = await make();
    await store.create(RECORD);
    const claim = { claim: "n1", cropKey: "crop:c-1:n1" };
    await store.insertComment(RECORD.id, COMMENT, "client", claim, KEY_HASH);
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "New", 3_000)).toBe(
      "missing",
    );
    await store.deleteClaim(RECORD.id, COMMENT.id, "n1");
    await store.insertComment(RECORD.id, COMMENT, "client");
    expect(await store.editClientComment(RECORD.id, COMMENT.id, KEY_HASH, "New", 3_000)).toBe(
      "missing",
    );
  });

  it("has no team on a share without a workspace: no team authors, no avatars", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.upsertReply(RECORD.id, REPLY);
    expect(await store.teamAuthors(RECORD.id)).toEqual(new Map());
    expect(await store.teamAuthors("no-such-share")).toEqual(new Map());
    expect(await store.teamReplyAuthors(RECORD.id)).toEqual(new Map());
    expect(await store.teamAvatar(RECORD.id, "A".repeat(22))).toBeNull();
    expect(await store.teamAvatar(RECORD.id, "not-a-key")).toBeNull();
  });

  it("opens no folder link without a workspace: a share's token is never a folder's (4b-4)", async () => {
    const store = await make();
    await store.create(RECORD);
    expect(await store.folderLink(RECORD.tokenHash)).toBeNull();
    expect(await store.pausedFolderLink(RECORD.tokenHash)).toBeNull();
    expect(await store.folderEntry(RECORD.tokenHash, "k".repeat(22))).toBeNull();
    expect(await store.folderEntries("no-such-link")).toEqual([]);
    expect(await store.folderBrand("no-such-link")).toEqual(SQUINT_BRAND);
    expect(await store.folderBrandLogo("no-such-link")).toBeNull();
  });

  it("has nothing team only on a share without a workspace, and runs a locked callback on itself", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    expect(await store.teamOnlyIds(RECORD.id)).toEqual({ comments: new Set(), replies: new Set() });
    const seen = await store.withShareLock(RECORD.id, async (locked) => {
      await locked.upsertReply(RECORD.id, REPLY);
      return (await locked.replies(RECORD.id)).map((row) => row.item.id);
    });
    expect(seen).toEqual([REPLY.id]);
    expect((await store.replies(RECORD.id)).map((row) => row.item.id)).toEqual([REPLY.id]);
  });

  it("serves a crop only while a visible comment with a crop has it (A42)", async () => {
    const services: ShareServices = { store: await make(), blobs: inlineBackend };
    await services.store.create(RECORD);
    const crop = (id: string) =>
      services.store.putBlob(RECORD.id, {
        key: `crop:${id}`,
        contentType: "image/png",
        size: PNG.length,
        location: { kind: "inline", bytes: PNG },
      });
    // The owner's comment keeps its crop at `crop:<id>` (no claim key).
    await services.store.upsertComment(RECORD.id, COMMENT, "owner");
    await crop(COMMENT.id);
    expect((await readBlob(services, RECORD, `crop:${COMMENT.id}`))?.bytes).toEqual(PNG);
    // A crop left behind once its comment went, or under a comment without one, isn't served.
    const { crop: _none, ...plain } = COMMENT;
    await services.store.upsertComment(RECORD.id, { ...plain, id: "plain" }, "owner");
    await crop("plain");
    await crop("gone");
    expect(await readBlob(services, RECORD, "crop:plain")).toBeNull();
    expect(await readBlob(services, RECORD, "crop:gone")).toBeNull();
    await services.store.deleteComments(RECORD.id, [COMMENT.id]);
    expect(await readBlob(services, RECORD, `crop:${COMMENT.id}`)).toBeNull();
  });

  it("keeps an owner's reply under its comment, on the share's sequence, replaced in place", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.upsertReply(RECORD.id, REPLY);
    const [comment] = await store.comments(RECORD.id);
    const [before] = await store.replies(RECORD.id);
    expect({ ...before, seq: 0 }).toEqual({ item: REPLY, origin: "owner", seq: 0 });
    expect(before?.seq).toBeGreaterThan(comment?.seq ?? Infinity);
    const edited = { ...REPLY, body: "Done.", editedAt: 4_000 };
    await store.upsertReply(RECORD.id, edited);
    expect(await store.replies(RECORD.id)).toEqual([{ ...before, item: edited }]);
    await store.upsertReply(RECORD.id, { ...REPLY, id: "r-2", createdAt: 3_500 });
    expect((await store.replies(RECORD.id)).map((row) => row.item.id)).toEqual(["r-1", "r-2"]);
  });

  it("never lets an owner's push change a client's reply, or move a reply to another comment", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.upsertComment(RECORD.id, { ...COMMENT, id: "c-2" }, "owner");
    const posted = { ...REPLY, id: "k-1", author: "Cleo" };
    expect(await store.addClientReply(RECORD.id, posted, REPLY_CAPS)).toBe("added");
    await store.upsertReply(RECORD.id, REPLY);
    const before = await store.replies(RECORD.id);
    await store.upsertReply(RECORD.id, { ...posted, body: "Old words", author: "Someone" });
    await store.upsertReply(RECORD.id, { ...REPLY, commentId: "c-2", body: "Moved" });
    expect(await store.replies(RECORD.id)).toEqual(before);
    expect(before.map((row) => [row.item.id, row.origin])).toEqual([
      ["k-1", "client"],
      ["r-1", "owner"],
    ]);
    expect(await store.addClientReply(RECORD.id, { ...posted, commentId: "c-2" }, REPLY_CAPS)).toBe(
      "exists",
    );
  });

  it("refuses a reply without its comment: unknown, or still being posted", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertReply(RECORD.id, REPLY);
    expect(await store.addClientReply(RECORD.id, REPLY, REPLY_CAPS)).toBe("missing");
    const claim = { claim: "n-1", cropKey: "crop:c-1:n-1" };
    await store.insertComment(RECORD.id, COMMENT, "client", claim);
    await store.upsertReply(RECORD.id, REPLY);
    expect(await store.addClientReply(RECORD.id, REPLY, REPLY_CAPS)).toBe("missing");
    expect(await store.replies(RECORD.id)).toEqual([]);
    await store.confirmComment(RECORD.id, COMMENT.id, "n-1");
    expect(await store.addClientReply(RECORD.id, REPLY, REPLY_CAPS)).toBe("added");
    expect(await store.addClientReply("no-such-share", REPLY, REPLY_CAPS)).toBe("missing");
    expect(await store.replies("no-such-share")).toEqual([]);
  });

  it("takes a client's reply only under an active comment, and leaves the comment as it is", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertComment(RECORD.id, COMMENT, "client");
    await store.upsertComment(
      RECORD.id,
      { ...COMMENT, id: "c-owner", status: "resolved" },
      "owner",
    );
    await store.setClientCommentStatus(RECORD.id, COMMENT.id, RESOLVE);
    const posted = { ...REPLY, id: "k-1", author: "Cleo" };
    expect(await store.addClientReply(RECORD.id, posted, REPLY_CAPS)).toBe("locked");
    const onOwners = { ...posted, commentId: "c-owner" };
    expect(await store.addClientReply(RECORD.id, onOwners, REPLY_CAPS)).toBe("locked");
    await store.setClientCommentStatus(RECORD.id, COMMENT.id, REOPEN);
    expect(await store.addClientReply(RECORD.id, posted, REPLY_CAPS)).toBe("added");
    // A retry of one that got through is told so, even once the comment is resolved.
    await store.setClientCommentStatus(RECORD.id, COMMENT.id, RESOLVE);
    expect(await store.addClientReply(RECORD.id, posted, REPLY_CAPS)).toBe("exists");
    const [comment] = (await store.comments(RECORD.id)).filter((row) => row.item.id === "c-1");
    expect(comment?.item.status).toBe("resolved");
    const [row] = await store.replies(RECORD.id);
    expect({ ...row, seq: 0 }).toEqual({ item: posted, origin: "client", seq: 0 });
    expect(row?.seq).toBeGreaterThan(comment?.seq ?? Infinity);
  });

  it("caps a link's replies and each comment's thread, the team's counted", async () => {
    const store = await make();
    await store.create(RECORD);
    for (const id of ["c-1", "c-2", "c-3"]) {
      await store.upsertComment(RECORD.id, { ...COMMENT, id }, "owner");
    }
    const caps = { link: 4, comment: 2 };
    const reply = (id: string, commentId: string) => ({ ...REPLY, id, commentId });
    await store.upsertReply(RECORD.id, reply("r-1", "c-1"));
    expect(await store.addClientReply(RECORD.id, reply("k-1", "c-1"), caps)).toBe("added");
    // c-1's thread is full; the link isn't.
    expect(await store.addClientReply(RECORD.id, reply("k-2", "c-1"), caps)).toBe("full");
    expect(await store.addClientReply(RECORD.id, reply("k-2", "c-2"), caps)).toBe("added");
    expect(await store.addClientReply(RECORD.id, reply("k-3", "c-3"), caps)).toBe("added");
    // Four on the link: every thread is closed to more.
    expect(await store.addClientReply(RECORD.id, reply("k-4", "c-3"), caps)).toBe("full");
    expect(await store.addClientReply(RECORD.id, reply("k-4", "c-2"), caps)).toBe("full");
    await store.deleteReplies(RECORD.id, ["k-3"]);
    expect(await store.addClientReply(RECORD.id, reply("k-4", "c-3"), caps)).toBe("added");
    expect((await store.replies(RECORD.id)).map((row) => row.item.id)).toEqual([
      "r-1",
      "k-1",
      "k-2",
      "k-4",
    ]);
  });

  it("deletes replies by id, with their comment, and with the share", async () => {
    const store = await make();
    await store.create(RECORD);
    for (const id of ["c-1", "c-2"]) {
      await store.upsertComment(RECORD.id, { ...COMMENT, id }, "owner");
    }
    for (const [id, commentId] of [
      ["r-1", "c-1"],
      ["r-2", "c-1"],
      ["r-3", "c-2"],
      ["r-4", "c-2"],
    ] as const) {
      await store.upsertReply(RECORD.id, { ...REPLY, id, commentId });
    }
    const ids = async () => (await store.replies(RECORD.id)).map((row) => row.item.id);
    await store.deleteReplies(RECORD.id, ["r-2", "unknown"]);
    expect(await ids()).toEqual(["r-1", "r-3", "r-4"]);
    await store.deleteComments(RECORD.id, ["c-1"]);
    expect(await ids()).toEqual(["r-3", "r-4"]);
    // A comment that comes back has no replies until they're pushed again.
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    expect(await ids()).toEqual(["r-3", "r-4"]);
    await store.remove(RECORD.id);
    expect(await store.replies(RECORD.id)).toEqual([]);
  });

  it("keeps a client's browser details beside the reply, never in it", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    const clientInfo = { userAgent: "Mozilla/5.0", viewport: { width: 390, height: 844 }, dpr: 3 };
    await store.addClientReply(RECORD.id, { ...REPLY, id: "k-1" }, REPLY_CAPS, clientInfo);
    await store.addClientReply(RECORD.id, { ...REPLY, id: "k-2" }, REPLY_CAPS);
    const [posted, plain] = await store.replies(RECORD.id);
    expect(posted?.clientInfo).toEqual(clientInfo);
    expect(posted?.item).not.toHaveProperty("clientInfo");
    expect(plain).not.toHaveProperty("clientInfo");
  });

  it("stores blobs, lists sizes, and deletes rows", async () => {
    const store = await make();
    await store.create(RECORD);
    const blob = {
      key: "crop:c-1",
      contentType: "image/png",
      size: PNG.length,
      location: { kind: "inline" as const, bytes: PNG },
    };
    await store.putBlob(RECORD.id, blob);
    expect(await store.blobSizes(RECORD.id)).toEqual([{ key: "crop:c-1", size: PNG.length }]);
    const read = await store.getBlob(RECORD.id, "crop:c-1");
    expect(read?.location.kind === "inline" && [...read.location.bytes]).toEqual([...PNG]);
    expect(await store.deleteBlobs(RECORD.id, ["crop:c-1"])).toHaveLength(1);
    expect(await store.getBlob(RECORD.id, "crop:c-1")).toBeNull();
    await store.upsertSnapshot(RECORD.id, SNAPSHOT, "owner");
    await store.deleteSnapshots(RECORD.id, [SNAPSHOT.id]);
    expect(await store.snapshots(RECORD.id)).toEqual([]);
  });

  it("keeps a pending comment invisible but claimed, then confirms it with a fresh seq", async () => {
    const store = await make();
    await store.create(RECORD);
    const claim = { claim: "n-1", cropKey: "crop:c-1:n-1" };
    expect(await store.insertComment(RECORD.id, COMMENT, "client", claim)).toBe(true);
    expect(await store.comments(RECORD.id)).toEqual([]);
    expect(await store.comments(RECORD.id, { includePending: true })).toHaveLength(1);
    expect(await store.cropKeyOf(RECORD.id, COMMENT.id)).toBeNull();
    expect(await store.insertComment(RECORD.id, COMMENT, "client")).toBe(false);
    await store.upsertSnapshot(RECORD.id, SNAPSHOT, "client");
    const [snapshot] = await store.snapshots(RECORD.id);
    expect(await store.confirmComment(RECORD.id, COMMENT.id, "n-other")).toBe(false);
    expect(await store.deleteClaim(RECORD.id, COMMENT.id, "n-other")).toBe(false);
    expect(await store.confirmComment(RECORD.id, COMMENT.id, "n-1")).toBe(true);
    const [confirmed] = await store.comments(RECORD.id);
    expect(confirmed?.item).toEqual(COMMENT);
    expect(await store.cropKeyOf(RECORD.id, COMMENT.id)).toBe("crop:c-1:n-1");
    // Confirmed after the snapshot was added, so a pull at the snapshot's seq still sees it.
    expect(confirmed?.seq).toBeGreaterThan(snapshot?.seq ?? Infinity);
    // Once visible, the claim can neither confirm again nor delete it.
    expect(await store.confirmComment(RECORD.id, COMMENT.id, "n-1")).toBe(false);
    expect(await store.deleteClaim(RECORD.id, COMMENT.id, "n-1")).toBe(false);
    expect(await store.comments(RECORD.id)).toHaveLength(1);
  });

  it("keeps a pending snapshot invisible until it's confirmed with a fresh seq", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertPendingSnapshot(RECORD.id, SNAPSHOT);
    expect(await store.snapshots(RECORD.id)).toEqual([]);
    expect(await store.snapshots(RECORD.id, { includePending: true })).toHaveLength(1);
    await store.upsertComment(RECORD.id, COMMENT, "client");
    const [comment] = await store.comments(RECORD.id);
    expect(await store.confirmSnapshot(RECORD.id, SNAPSHOT.id)).toBe(true);
    const [confirmed] = await store.snapshots(RECORD.id);
    expect(confirmed).toMatchObject({ item: SNAPSHOT, origin: "client" });
    expect(confirmed?.seq).toBeGreaterThan(comment?.seq ?? Infinity);
    expect(await store.confirmSnapshot(RECORD.id, SNAPSHOT.id)).toBe(false);
    expect(await store.deleteStalePendingSnapshots(RECORD.id, Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it("expires only stale pending snapshots", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.insertPendingSnapshot(RECORD.id, { ...SNAPSHOT, id: "old", createdAt: 1 });
    await store.insertPendingSnapshot(RECORD.id, { ...SNAPSHOT, id: "new", createdAt: 5 });
    await store.upsertSnapshot(RECORD.id, { ...SNAPSHOT, id: "owner", createdAt: 1 }, "owner");
    expect(await store.deleteStalePendingSnapshots(RECORD.id, 2)).toEqual(["old"]);
    expect(await store.confirmSnapshot(RECORD.id, "old")).toBe(false);
    const left = await store.snapshots(RECORD.id, { includePending: true });
    expect(left.map((row) => row.item.id).sort()).toEqual(["new", "owner"]);
  });

  it("binds confirms and deletes to the claim that holds the row", async () => {
    const store = await make();
    await store.create(RECORD);
    const pending = { ...COMMENT, createdAt: 1 };
    await store.insertComment(RECORD.id, pending, "client", { claim: "a", cropKey: "crop:c-1:a" });
    // Expiry wins: the expired claim can't confirm or delete what comes after it.
    expect(await store.deleteStalePending(RECORD.id, 2)).toEqual([COMMENT.id]);
    expect(await store.confirmComment(RECORD.id, COMMENT.id, "a")).toBe(false);
    await store.insertComment(RECORD.id, COMMENT, "client", { claim: "b", cropKey: "crop:c-1:b" });
    expect(await store.deleteClaim(RECORD.id, COMMENT.id, "a")).toBe(false);
    expect(await store.confirmComment(RECORD.id, COMMENT.id, "a")).toBe(false);
    expect(await store.deleteClaim(RECORD.id, COMMENT.id, "b")).toBe(true);
    expect(await store.comments(RECORD.id, { includePending: true })).toEqual([]);
  });

  it("keeps upload parts in order until they're deleted", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.putBlobPart(RECORD.id, "snapshot:snap-1", 1, new Uint8Array([3, 4]));
    await store.putBlobPart(RECORD.id, "snapshot:snap-1", 0, new Uint8Array([1, 2]));
    const parts = await store.blobParts(RECORD.id, "snapshot:snap-1");
    expect(parts.map(({ part, bytes }) => [part, [...bytes]])).toEqual([
      [0, [1, 2]],
      [1, [3, 4]],
    ]);
    await store.deleteBlobParts(RECORD.id, "snapshot:snap-1");
    expect(await store.blobParts(RECORD.id, "snapshot:snap-1")).toEqual([]);
  });

  it("removes a share with everything under it", async () => {
    const store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.putBlob(RECORD.id, {
      key: "image",
      contentType: "image/png",
      size: 1,
      location: { kind: "vercel", url: "https://blob.example/x" },
    });
    expect(await store.remove(RECORD.id)).toEqual([
      { kind: "vercel", url: "https://blob.example/x" },
    ]);
    expect(await store.byId(RECORD.id)).toBeNull();
    expect(await store.exists(RECORD.id)).toBe(false);
    expect(await store.comments(RECORD.id)).toEqual([]);
  });
});

describe("migrate", () => {
  it("is idempotent", async () => {
    const db = adapt(new PGlite());
    expect(await migrate(db)).toEqual(MIGRATIONS.map((migration) => migration.id));
    expect(await migrate(db)).toEqual([]);
  });

  it("lists every file in migrations/, in order", () => {
    const files = readdirSync(new URL("../../migrations", import.meta.url))
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => name.replace(/\.sql$/, ""));
    expect(MIGRATIONS.map((migration) => migration.id)).toEqual(files);
  });

  it("006 turns shared image projects into one-page projects the owner's browser agrees with", async () => {
    const db = adapt(new PGlite());
    await db.query(`CREATE TABLE squint_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const migration of MIGRATIONS.slice(0, 5)) {
      await db.query(migration.sql);
      await db.query("INSERT INTO squint_migrations (id) VALUES ($1)", [migration.id]);
    }
    // Two shares saved before pages: an image project and a website.
    const legacy = {
      name: "Checkout",
      source: { kind: "image", fileName: "checkout.png", referenceUrl: "https://acme.example/" },
    };
    const onImage = { ...COMMENT, id: "on-image", snapshotId: undefined, crop: undefined };
    const onSnapshot = { ...COMMENT, id: "on-snapshot", crop: undefined };
    const insertShare = "INSERT INTO squint_shares VALUES ($1, $2, $3, $4, 1, 1)";
    await db.query(insertShare, ["old", "a".repeat(64), "b".repeat(64), JSON.stringify(legacy)]);
    await db.query(insertShare, [
      "site",
      "c".repeat(64),
      "d".repeat(64),
      JSON.stringify(STATE.project),
    ]);
    const insertComment =
      "INSERT INTO squint_share_comments (share_id, id, data, origin) VALUES ($1, $2, $3, 'owner')";
    await db.query(insertComment, ["old", "on-image", JSON.stringify(onImage)]);
    await db.query(insertComment, ["old", "on-snapshot", JSON.stringify(onSnapshot)]);
    await db.query(insertComment, ["site", "frame", JSON.stringify(onImage)]);
    await db.query(
      "INSERT INTO squint_share_blobs (share_id, key, content_type, size, bytes) VALUES ('old', 'image', 'image/png', $1, $2)",
      [PNG.length, PNG],
    );
    await db.query(
      "INSERT INTO squint_share_blob_parts (share_id, key, part, bytes) VALUES ('old', 'image', 0, $1)",
      [PNG],
    );

    expect(await migrate(db)).toEqual(MIGRATIONS.slice(5).map((migration) => migration.id));
    const store = createPostgresStore(db);
    const project = (await store.byId("old"))?.project;
    expect(project).toEqual({
      name: "Checkout",
      source: {
        kind: "pages",
        origin: "image",
        fileName: "checkout.png",
        referenceUrl: "https://acme.example/",
        pages: [{ id: "page-1", name: "checkout.png" }],
      },
    });
    expect(projectSchema.safeParse(project).success).toBe(true);
    const comments = (await store.comments("old")).map((row) => row.item);
    expect(comments).toEqual([{ ...onImage, pageId: "page-1" }, onSnapshot]);
    expect(await store.blobSizes("old")).toEqual([{ key: "page:page-1", size: PNG.length }]);
    expect(await store.blobParts("old", "image")).toEqual([]);
    // A website share is untouched.
    expect((await store.byId("site"))?.project).toEqual(STATE.project);
    expect((await store.comments("site")).map((row) => row.item)).toEqual([onImage]);

    // The owner's browser migrates the same project to the same shape: nothing is sent again.
    const parsed = parseData(
      JSON.stringify({
        version: 2,
        folders: [{ id: "f", name: "F", createdAt: 1 }],
        projects: [
          {
            id: "local",
            folderId: "f",
            name: "Checkout",
            source: { ...legacy.source, blobKey: "image:local" },
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        comments: [onImage, onSnapshot].map((comment) => ({ ...comment, projectId: "local" })),
      }),
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    const [local] = parsed.data.projects;
    if (!local) throw new Error("no project");
    const pushed = toShareState(local, parsed.data.comments, [], []);
    // Apart from the project's creation time, which browsers now add (pushed once, for retention).
    const { createdAt: _created, ...pushedProject } = pushed.project;
    expect(digest(pushedProject)).toBe(digest(project));
    expect(pushed.comments.map(digest)).toEqual(comments.map(digest));

    // Running it again changes nothing.
    const sql = MIGRATIONS.find((migration) => migration.id === "006_squint_share_pages")?.sql;
    await db.query(sql ?? "");
    expect((await store.byId("old"))?.project).toEqual(project);
    expect((await store.comments("old")).map((row) => row.item)).toEqual(comments);
  });

  /** The migrations as they were when 007 shipped: its tests stop there. */
  const UP_TO_007 = MIGRATIONS.slice(0, 7);

  /** A database migrated up to 006, as one was before 007 shipped. */
  async function before007(): Promise<Queryable> {
    const db = adapt(new PGlite());
    await db.query(`CREATE TABLE squint_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const migration of MIGRATIONS.slice(0, 6)) {
      await db.query(migration.sql);
      await db.query("INSERT INTO squint_migrations (id) VALUES ($1)", [migration.id]);
    }
    return db;
  }

  const DAY = 86_400_000;
  const insertShare = "INSERT INTO squint_shares VALUES ($1, $2, $3, $4, $5, $5)";

  /** The stored deletion date, read from the table: the store itself needs the current schema. */
  async function storedExpiry(db: Queryable, id: string): Promise<number | null> {
    const { rows } = await db.query<{ expires_at: string | null }>(
      "SELECT expires_at FROM squint_shares WHERE id = $1",
      [id],
    );
    const value = rows[0]?.expires_at;
    return value === undefined || value === null ? null : Number(value);
  }

  /** Saves a share made at `sharedAt` whose project says it was created at `createdAt`. */
  async function legacyShare(db: Queryable, id: string, createdAt: unknown, sharedAt: number) {
    const project = { ...STATE.project, createdAt };
    const hash = digest(id);
    await db.query(insertShare, [id, hash, hash, JSON.stringify(project), sharedAt]);
  }

  it("007 backfills when each share expires, by the same rule as the server", async () => {
    const db = await before007();
    // Links dated after the migration runs, so its deploy-time floor never decides here: this
    // compares the steady-state rule alone (the next test covers the floor).
    const SHARED = Date.UTC(2100, 9, 10);
    const CREATED = Date.UTC(2100, 9, 1);
    const cases: Record<string, unknown> = {
      ms: CREATED,
      // Over 25 days before the link: the 5-day notice floor decides.
      ancient: SHARED - 40 * DAY,
      seconds: Math.floor(CREATED / 1000),
      future: SHARED + 1,
      fraction: CREATED + 0.5,
      text: String(CREATED),
      null: null,
      huge: 1e30,
      none: undefined,
    };
    for (const [id, createdAt] of Object.entries(cases)) {
      await legacyShare(db, id, createdAt, SHARED);
    }

    expect(await migrate(db, UP_TO_007)).toEqual(["007_squint_shares_expires_at"]);
    const stored: Record<string, number | null> = {};
    const expected: Record<string, number> = {};
    for (const [id, createdAt] of Object.entries(cases)) {
      stored[id] = await storedExpiry(db, id);
      expected[id] = shareExpiresAt({ createdAt } as { createdAt?: number }, SHARED);
    }
    expect(stored).toEqual(expected);
    const fromLink = SHARED + 30 * DAY;
    expect(stored).toEqual({
      ms: CREATED + 30 * DAY,
      ancient: SHARED + 5 * DAY,
      seconds: fromLink,
      future: fromLink,
      fraction: fromLink,
      text: fromLink,
      null: fromLink,
      huge: fromLink,
      none: fromLink,
    });

    // The expiry query can use the index.
    await db.query("SET enable_seqscan = off");
    const plan = await db.query<{ "QUERY PLAN": string }>(
      "EXPLAIN SELECT id FROM squint_shares WHERE expires_at <= 5 ORDER BY expires_at, id LIMIT 100",
    );
    expect(plan.rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain(
      "squint_shares_expires_at_idx",
    );

    // Running it again changes nothing.
    const sql = MIGRATIONS.find(
      (migration) => migration.id === "007_squint_shares_expires_at",
    )?.sql;
    await db.query(sql ?? "");
    expect(await storedExpiry(db, "ms")).toBe(CREATED + 30 * DAY);
  });

  it("007 gives shares already old when it runs 5 days' notice from then", async () => {
    const db = await before007();
    const now = Date.now();
    // Shared 60 days ago; shared 27 days ago, 3 days from its 30; shared yesterday.
    await legacyShare(db, "stale", now - 61 * DAY, now - 60 * DAY);
    await legacyShare(db, "nearly", now - 27 * DAY, now - 27 * DAY);
    await legacyShare(db, "recent", now - 2 * DAY, now - DAY);

    const from = Date.now();
    expect(await migrate(db, UP_TO_007)).toEqual(["007_squint_shares_expires_at"]);
    // Postgres rounds its clock to the nearest ms, so up to 1 ms past `Date.now()`.
    const to = Date.now() + 1;

    for (const id of ["stale", "nearly"]) {
      const expiresAt = (await storedExpiry(db, id)) ?? 0;
      expect(expiresAt).toBeGreaterThanOrEqual(from + 5 * DAY);
      expect(expiresAt).toBeLessThanOrEqual(to + 5 * DAY);
    }
    // A share with more than 5 days left keeps the server's own date.
    expect(await storedExpiry(db, "recent")).toBe(
      shareExpiresAt({ createdAt: now - 2 * DAY }, now - DAY),
    );
  });

  it("007 lets a deployment that doesn't send expires_at still create shares", async () => {
    const db = await before007();
    await migrate(db, UP_TO_007);

    const from = Date.now();
    await db.query(
      "INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at) VALUES ('bare', 'x', 'y', '{}', 1, 1)",
    );
    const to = Date.now() + 1;

    // 30 days from the insert, like a share the current code makes.
    const expiresAt = (await storedExpiry(db, "bare")) ?? 0;
    expect(expiresAt).toBeGreaterThanOrEqual(from + 30 * DAY);
    expect(expiresAt).toBeLessThanOrEqual(to + 30 * DAY);
    await expect(
      db.query("UPDATE squint_shares SET expires_at = NULL WHERE id = 'bare'"),
    ).rejects.toThrow(/expires_at/);
  });
});

describe("migration 022 (workspace shares)", () => {
  /** A database as it was before 022: every migration up to 021. */
  async function before022(): Promise<Queryable> {
    const db = adapt(new PGlite());
    await migrate(db, MIGRATIONS.slice(0, 21));
    return db;
  }

  async function workspaceShare(db: Queryable, id: string, expiresAt: number | null) {
    await db.query(
      `INSERT INTO squint_shares
         (id, token_hash, owner_key_hash, project, created_at, updated_at, expires_at, workspace_id)
       VALUES ($1, $2, $2, '{}', 1, 1, $3, (SELECT id FROM workspaces WHERE slug = 'acme'))`,
      [id, digest(id), expiresAt],
    );
  }

  it("keeps a share written before it working, and expires anonymous shares only", async () => {
    const db = await before022();
    const store = storeBefore035(db);
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.putBlob(RECORD.id, {
      key: "page:p1",
      contentType: "image/png",
      size: PNG.length,
      location: { kind: "inline", bytes: PNG },
    });

    expect(await migrate(db)).toEqual(MIGRATIONS.slice(21).map((migration) => migration.id));
    expect(await store.byId(RECORD.id)).toEqual(RECORD);
    expect(await store.byTokenHash(RECORD.tokenHash)).toEqual(RECORD);
    expect((await store.comments(RECORD.id)).map((row) => row.item)).toEqual([COMMENT]);
    expect(await store.blobSizes(RECORD.id)).toEqual([{ key: "page:p1", size: PNG.length }]);
    const updated = { name: "Renamed", source: RECORD.project.source };
    await store.setProject(RECORD.id, updated, 5, RECORD.expiresAt + 1);
    expect(await store.byId(RECORD.id)).toMatchObject({ project: updated, updatedAt: 5 });

    await db.query("INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme')");
    await workspaceShare(db, "kept", null);
    await workspaceShare(db, "dated", 1);
    const later = RECORD.expiresAt + 10;
    expect(await store.expiredIds(later, 100)).toEqual([RECORD.id]);

    // The daily expiry's query reads the partial index.
    await db.query("SET enable_seqscan = off");
    const plan = await db.query<{ "QUERY PLAN": string }>(
      `EXPLAIN SELECT id FROM squint_shares WHERE workspace_id IS NULL AND expires_at <= 5
       ORDER BY expires_at, id LIMIT 100`,
    );
    expect(plan.rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain(
      "squint_shares_anonymous_expires_at_idx",
    );
    await db.query("SET enable_seqscan = on");

    // Running it again changes nothing.
    const sql = MIGRATIONS.find((migration) => migration.id === "022_squint_shares_workspace")?.sql;
    await db.query(sql ?? "");
    expect(await store.byId(RECORD.id)).toMatchObject({ project: updated });
    expect(await store.expiredIds(later, 100)).toEqual([RECORD.id]);
  });

  it("still requires a deletion date on anonymous shares, and a workspace for a project", async () => {
    const db = adapt(new PGlite());
    await migrate(db);
    await expect(
      db.query(
        "INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at) VALUES ('bare', 'x', 'y', '{}', 1, 1)",
      ),
    ).rejects.toThrow(/squint_shares_anonymous_expire/);
    await expect(
      db.query(
        "INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at, expires_at, project_id) VALUES ('p', 'x', 'y', '{}', 1, 1, 2, 'p1')",
      ),
    ).rejects.toThrow(/squint_shares_project_in_workspace/);
  });
});

describe.each(stores)("%s store: two posts with the same id at once", (_name, make) => {
  it("lets exactly one win, stores its crop, and leaves nothing of the other", async () => {
    const services: ShareServices = { store: await make(), blobs: inlineBackend };
    const { store } = services;
    await store.create(RECORD);
    const input = {
      id: "same",
      x: 1,
      y: 1,
      body: "Hi",
      author: "Cleo",
      crop: { rect: { x: 0, y: 0, width: 4, height: 4 } },
    };
    const cropA = new Uint8Array([...PNG, 0xaa]);
    const cropB = new Uint8Array([...PNG, 0xbb]);
    const [a, b] = await Promise.all([
      addClientComment(services, RECORD, input, cropA, 1),
      addClientComment(services, RECORD, input, cropB, 2),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser).toMatchObject({ ok: false, status: 409 });
    const winnerCrop = a.ok ? cropA : cropB;
    const stored = await readBlob(services, RECORD, "crop:same");
    expect([...(stored?.bytes ?? [])]).toEqual([...winnerCrop]);
    expect(await storedBlobs(store)).toEqual([
      { key: "crop:same:<claim>", size: winnerCrop.length },
    ]);
    const visible = await store.comments(RECORD.id);
    expect(visible.map((row) => row.item.createdAt)).toEqual([a.ok ? 1 : 2]);
  });
});

describe.each(stores)("%s store: claims orphaned mid-post", (_name, make) => {
  const NOW = 10_000_000;
  const STALE = NOW - PENDING_STALE_MS - 1;
  const rect = { x: 0, y: 0, width: 4, height: 4 };
  const input = { id: "orphan", x: 1, y: 1, body: "Hi", author: "Cleo", crop: { rect } };
  const oldCrop = new Uint8Array([...PNG, 0x01]);
  const newCrop = new Uint8Array([...PNG, 0x02]);
  const OLD_CLAIM = { claim: "old", cropKey: "crop:orphan:old" };

  /** A share with a pending claim made at `claimedAt`, and the crop its request had stored. */
  async function orphaned(claimedAt: number): Promise<ShareServices> {
    const services: ShareServices = { store: await make(), blobs: inlineBackend };
    const { store } = services;
    await store.create(RECORD);
    const comment = {
      ...input,
      status: "active" as const,
      createdAt: claimedAt,
      updatedAt: claimedAt,
    };
    await store.insertComment(RECORD.id, comment, "client", OLD_CLAIM);
    const location = { kind: "inline" as const, bytes: oldCrop };
    await store.putBlob(RECORD.id, {
      key: OLD_CLAIM.cropKey,
      contentType: "image/png",
      size: oldCrop.length,
      location,
    });
    return services;
  }

  it("lets a retry reclaim a stale claim: one visible row, with the retry's crop", async () => {
    const services = await orphaned(STALE);
    expect(await addClientComment(services, RECORD, input, newCrop, NOW)).toMatchObject({
      ok: true,
    });
    const visible = await services.store.comments(RECORD.id, { includePending: true });
    expect(visible.map((row) => [row.item.id, row.item.createdAt])).toEqual([["orphan", NOW]]);
    expect(await services.store.pendingSince(RECORD.id, "orphan")).toBeNull();
    const stored = await readBlob(services, RECORD, "crop:orphan");
    expect([...(stored?.bytes ?? [])]).toEqual([...newCrop]);
    expect(await storedBlobs(services.store)).toEqual([
      { key: "crop:orphan:<claim>", size: newCrop.length },
    ]);
    const keys = (await services.store.blobSizes(RECORD.id)).map((blob) => blob.key);
    expect(keys).not.toContain(OLD_CLAIM.cropKey);
  });

  it("drops the stale crop when the retry has none", async () => {
    const services = await orphaned(STALE);
    const { crop: _none, ...plain } = input;
    expect(await addClientComment(services, RECORD, plain, null, NOW)).toMatchObject({ ok: true });
    expect(await services.store.blobSizes(RECORD.id)).toEqual([]);
  });

  it("still refuses a claim in progress (409 pending), so a race has one winner", async () => {
    const services = await orphaned(NOW - 1_000);
    expect(await addClientComment(services, RECORD, input, newCrop, NOW)).toMatchObject({
      ok: false,
      status: 409,
      error: "pending",
    });
    expect(await services.store.pendingSince(RECORD.id, "orphan")).toBe(NOW - 1_000);
    expect(await services.store.blobSizes(RECORD.id)).toEqual([
      { key: OLD_CLAIM.cropKey, size: oldCrop.length },
    ]);
  });

  it("expires stale claims and their crops, and leaves fresh ones", async () => {
    const services = await orphaned(STALE);
    const fresh = {
      ...input,
      id: "fresh",
      status: "active" as const,
      createdAt: NOW,
      updatedAt: NOW,
    };
    await services.store.insertComment(RECORD.id, fresh, "client", {
      claim: "fresh",
      cropKey: "crop:fresh:fresh",
    });
    await expireStalePending(services, RECORD, NOW);
    const left = await services.store.comments(RECORD.id, { includePending: true });
    expect(left.map((row) => row.item.id)).toEqual(["fresh"]);
    expect(await services.store.blobSizes(RECORD.id)).toEqual([]);
  });
});

/**
 * A blob backend whose first save waits until the test lets it finish (or fail):
 * a slow upload, without real waiting. Later saves go straight through.
 */
function gatedBlobs() {
  let markStarted = () => undefined as void;
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  let open = (_error?: Error) => undefined as void;
  const gate = new Promise<Error | undefined>((resolve) => (open = resolve));
  let first = true;
  const blobs: BlobBackend = {
    ...inlineBackend,
    save: async (shareId, key, bytes, contentType) => {
      if (first) {
        first = false;
        markStarted();
        const error = await gate;
        if (error) throw error;
      }
      return inlineBackend.save(shareId, key, bytes, contentType);
    },
  };
  return { blobs, started, finish: () => open(), fail: (error: Error) => open(error) };
}

describe.each(stores)("%s store: an upload that outlives its claim", (_name, make) => {
  const T0 = 10_000_000;
  const LATER = T0 + PENDING_STALE_MS + 1;
  const rect = { x: 0, y: 0, width: 4, height: 4 };
  const input = { id: "slow", x: 1, y: 1, body: "Hi", author: "Cleo", crop: { rect } };
  const cropA = new Uint8Array([...PNG, 0x0a]);
  const cropB = new Uint8Array([...PNG, 0x0b]);

  /** A share whose first post (`a`, at T0) is stuck mid-upload. */
  async function stuck() {
    const gated = gatedBlobs();
    const services: ShareServices = { store: await make(), blobs: gated.blobs };
    await services.store.create(RECORD);
    const a = addClientComment(services, RECORD, input, cropA, T0);
    await gated.started;
    return { services, gated, a };
  }

  async function visibleCrop(services: ShareServices) {
    const rows = await services.store.comments(RECORD.id);
    const crop = await readBlob(services, RECORD, "crop:slow");
    return { rows: rows.map((row) => row.item.createdAt), crop: [...(crop?.bytes ?? [])] };
  }

  it("Z: expired mid-upload, it reports 409 pending (never 201) and leaves nothing", async () => {
    const { services, gated, a } = await stuck();
    await expireStalePending(services, RECORD, LATER);
    gated.finish();
    expect(await a).toMatchObject({ ok: false, status: 409, error: "pending" });
    expect(await services.store.comments(RECORD.id, { includePending: true })).toEqual([]);
    expect(await services.store.blobSizes(RECORD.id)).toEqual([]);
    // The client kept its draft; its retry posts it.
    expect(await addClientComment(services, RECORD, input, cropA, LATER)).toMatchObject({
      ok: true,
    });
    expect(await visibleCrop(services)).toEqual({ rows: [LATER], crop: [...cropA] });
  });

  it("X: reclaimed mid-upload, its failure deletes neither the retry's row nor its crop", async () => {
    const { services, gated, a } = await stuck();
    expect(await addClientComment(services, RECORD, input, cropB, LATER)).toMatchObject({
      ok: true,
    });
    gated.fail(new Error("upload timed out"));
    await expect(a).rejects.toThrow("upload timed out");
    expect(await visibleCrop(services)).toEqual({ rows: [LATER], crop: [...cropB] });
    expect(await storedBlobs(services.store)).toEqual([
      { key: "crop:slow:<claim>", size: cropB.length },
    ]);
  });

  it("Y: reclaimed mid-upload, its late success neither confirms nor overwrites the retry's crop", async () => {
    const { services, gated, a } = await stuck();
    expect(await addClientComment(services, RECORD, input, cropB, LATER)).toMatchObject({
      ok: true,
    });
    gated.finish();
    expect(await a).toMatchObject({ ok: false, status: 409, error: "pending" });
    expect(await visibleCrop(services)).toEqual({ rows: [LATER], crop: [...cropB] });
    expect(await storedBlobs(services.store)).toEqual([
      { key: "crop:slow:<claim>", size: cropB.length },
    ]);
    // A retry of the slow post learns it's already there.
    expect(await addClientComment(services, RECORD, input, cropA, LATER + 1)).toMatchObject({
      ok: false,
      status: 409,
      error: "exists",
    });
  });

  it("keeps the crop of an owner or legacy row at `crop:<id>`", async () => {
    const services: ShareServices = { store: await make(), blobs: inlineBackend };
    await services.store.create(RECORD);
    const legacy = { ...input, status: "active" as const, createdAt: T0, updatedAt: T0 };
    await services.store.insertComment(RECORD.id, legacy, "client");
    await services.store.putBlob(RECORD.id, {
      key: "crop:slow",
      contentType: "image/png",
      size: cropA.length,
      location: { kind: "inline", bytes: cropA },
    });
    expect(await visibleCrop(services)).toEqual({ rows: [T0], crop: [...cropA] });
    await expireStalePending(services, RECORD, LATER);
    expect(await services.store.blobSizes(RECORD.id)).toHaveLength(1);
  });
});

describe.each(stores)("%s store: a client capture while its image is stored", (_name, make) => {
  const T0 = 20_000_000;
  const image = (_url: URL, width: number) =>
    Promise.resolve({
      body: new Uint8Array(JPEG),
      contentType: "image/jpeg",
      width,
      height: 900,
      scale: 1,
    });

  /**
   * A share with a stale pending comment (so expiry runs a cleanup), and a capture stuck
   * mid-upload. Once the upload finishes, a cleanup runs right after the image's blob row is
   * written: inside the gap before the snapshot is confirmed.
   */
  async function capturing() {
    const gated = gatedBlobs();
    const store = await make();
    const services: ShareServices = { store, blobs: gated.blobs };
    const hooked: ShareServices = {
      ...services,
      store: {
        ...store,
        putBlob: async (id, blob) => {
          await store.putBlob(id, blob);
          await expireStalePending(services, RECORD, T0);
        },
      },
    };
    await store.create(RECORD);
    const stale = { ...COMMENT, id: "stale", createdAt: T0 - PENDING_STALE_MS - 1 };
    await store.insertComment(RECORD.id, stale, "client", { claim: "x", cropKey: "crop:stale:x" });
    const added = captureForClient(hooked, RECORD, 1024, image, T0);
    await gated.started;
    return { services, gated, added };
  }

  it("is invisible until stored, and a cleanup in the gap keeps its image", async () => {
    const { services, gated, added } = await capturing();
    expect(await services.store.snapshots(RECORD.id)).toEqual([]);
    expect((await pullChanges(services.store, RECORD, 0)).snapshots).toEqual([]);
    gated.finish();
    const result = await added;
    // The cleanup did run in the gap: it expired the stale comment.
    expect(await services.store.pendingSince(RECORD.id, "stale")).toBeNull();
    expect(result.ok).toBe(true);
    const id = result.ok ? result.value.id : "";
    expect((await pullChanges(services.store, RECORD, 0)).snapshots.map((s) => s.id)).toEqual([id]);
    const stored = await readBlob(services, RECORD, `snapshot:${id}`);
    expect([...(stored?.bytes ?? [])]).toEqual([...JPEG]);
  });

  it("is expired with its image if it outlives its request, and never reported", async () => {
    const { services, gated, added } = await capturing();
    await expireStalePending(services, RECORD, T0 + PENDING_STALE_MS + 1);
    gated.finish();
    await expect(added).rejects.toThrow("expired");
    expect(await services.store.snapshots(RECORD.id, { includePending: true })).toEqual([]);
    expect(await services.store.blobSizes(RECORD.id)).toEqual([]);
  });
});

describe("postgres store: a reply whose comment is deleted as it's written", () => {
  /**
   * The store over `db`, where every reply insert fails as Postgres's foreign
   * key does once the comment's delete commits between the statement's check
   * and its insert (23503); the real race runs in `share-replies-concurrency.test.ts`.
   */
  function racing(db: Queryable, error: Error): ShareStore {
    return createPostgresStore({
      query: (text, params) =>
        text.includes("INSERT INTO squint_share_replies")
          ? Promise.reject(error)
          : db.query(text, params),
    });
  }

  const foreignKey = Object.assign(new Error("violates foreign key constraint"), { code: "23503" });

  it("adds nothing and says the comment is missing, never a storage error", async () => {
    const db = await migratedPglite();
    const store = racing(db, foreignKey);
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await expect(store.upsertReply(RECORD.id, REPLY)).resolves.toBeUndefined();
    expect(await store.addClientReply(RECORD.id, REPLY, REPLY_CAPS)).toBe("missing");
    expect(await store.replies(RECORD.id)).toEqual([]);
  });

  it("still fails on any other error", async () => {
    const db = await migratedPglite();
    const store = racing(db, Object.assign(new Error("disk full"), { code: "53100" }));
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await expect(store.upsertReply(RECORD.id, REPLY)).rejects.toThrow("disk full");
    await expect(store.addClientReply(RECORD.id, REPLY, REPLY_CAPS)).rejects.toThrow("disk full");
  });
});

describe("postgres store: the share's lock", () => {
  it("refuses to take it over a bare connection, where it would be let go at once", async () => {
    const db = await migratedPglite();
    const bare = createPostgresStore({ query: (text, params) => db.query(text, params) });
    await expect(bare.withShareLock(RECORD.id, () => Promise.resolve(1))).rejects.toThrow(
      /transaction/,
    );
    // A store known to be in a transaction (as a route hands it over) takes it.
    await db.transaction(async (tx) => {
      const held = createPostgresStore(tx, true);
      expect(await held.withShareLock(RECORD.id, () => Promise.resolve(2))).toBe(2);
    });
  });
});

const reactionClosers: Array<() => Promise<void>> = [];

/** The memory store, and Postgres on PGlite and, with TEST_DATABASE_URL, on a real server. */
const reactionStores: Array<[string, () => Promise<ShareStore>]> = [
  ...stores,
  ...(TEST_DATABASE_URL
    ? [
        [
          "postgres (TEST_DATABASE_URL)",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string);
            reactionClosers.push(() => fresh.close());
            await migrate(fresh.db);
            return createPostgresStore(fresh.db);
          },
        ] as [string, () => Promise<ShareStore>],
      ]
    : []),
];

describe.each(reactionStores)("%s store: guests' comment reactions", (_name, make) => {
  /** Guests by their key on the link, unnamed unless given one. */
  const ana = { key: "g-ana", name: null };
  const ben = { key: "g-ben", name: null };
  const cleo = { key: "g-cleo", name: null };
  const ON_COMMENT: LinkReactionTarget = { commentId: COMMENT.id, replyId: null };
  const ON_REPLY: LinkReactionTarget = { commentId: COMMENT.id, replyId: REPLY.id };
  const CAP = 10_000;

  let store: ShareStore;
  /** Each write a millisecond after the last, as requests come. */
  let clock = 0;

  afterEach(async () => {
    for (const close of reactionClosers.splice(0)) await close();
  });

  /** RECORD with COMMENT (active) and its REPLY, as the owner pushed them. */
  beforeEach(async () => {
    store = await make();
    await store.create(RECORD);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await store.upsertReply(RECORD.id, REPLY);
  });

  const react = (
    actor: { key: string; name: string | null },
    on = true,
    reaction: ReactionId = "love",
    target: LinkReactionTarget = ON_COMMENT,
    cap = CAP,
  ) => store.setClientReaction(RECORD.id, target, reaction, actor, on, cap, (clock += 1));

  /** The target's reactions as the guest with `key` sees them. */
  const seen = async (key: string | null, target: LinkReactionTarget = ON_COMMENT) =>
    (await store.reactions(RECORD.id, key)).get(linkTargetKey(target));

  /** Who has `reaction` on the target, oldest first. */
  const names = async (reaction: ReactionId = "love", target = ON_COMMENT) =>
    ((await seen(null, target))?.[reaction]?.actors ?? []).map((actor) => actor.name);

  it("puts a reaction on and takes it off, saying whether anything changed", async () => {
    expect(await react(ana)).toBe("set");
    expect(await react(ana)).toBe("same");
    expect(await seen(ana.key)).toEqual({
      love: { count: 1, actors: [{ name: "Guest 1", you: true }], mine: true },
    });
    // Another guest, and a guest with no cookie, see it without `you`, and no key.
    expect(await seen(ben.key)).toEqual({
      love: { count: 1, actors: [{ name: "Guest 1" }], mine: false },
    });
    expect(await seen(null)).toEqual(await seen(ben.key));
    expect(await react(ana, false)).toBe("set");
    expect(await react(ana, false)).toBe("same");
    expect(await react(ben, false)).toBe("same");
    expect(await store.reactions(RECORD.id, ana.key)).toEqual(new Map());
  });

  it("keeps each guest's and each reaction's own row, on comments and replies apart", async () => {
    await react(ana);
    await react(ben);
    await react(ana, true, "hmm");
    await react(ben, true, "wow", ON_REPLY);
    expect(await seen(ben.key)).toEqual({
      love: {
        count: 2,
        actors: [{ name: "Guest 1" }, { name: "Guest 2", you: true }],
        mine: true,
      },
      hmm: { count: 1, actors: [{ name: "Guest 1" }], mine: false },
    });
    expect(await seen(ben.key, ON_REPLY)).toEqual({
      wow: { count: 1, actors: [{ name: "Guest 2", you: true }], mine: true },
    });
  });

  it("lists who reacted oldest first, and one who came back last", async () => {
    await react(ana);
    await react(ben);
    await react(cleo);
    expect(await names()).toEqual(["Guest 1", "Guest 2", "Guest 3"]);
    await react(ana, false);
    await react(ana);
    expect(await names()).toEqual(["Guest 2", "Guest 3", "Guest 1"]);
  });

  it("answers missing for an unknown or pending comment and a reply under another comment", async () => {
    await store.upsertComment(RECORD.id, { ...COMMENT, id: "c-2", crop: undefined }, "owner");
    await store.insertComment(RECORD.id, { ...COMMENT, id: "c-pending" }, "client", {
      claim: "n-1",
      cropKey: "crop:c-pending:n-1",
    });
    const targets: LinkReactionTarget[] = [
      { commentId: "c-unknown", replyId: null },
      { commentId: "c-pending", replyId: null },
      { commentId: "c-2", replyId: REPLY.id },
      { commentId: COMMENT.id, replyId: "r-unknown" },
    ];
    for (const target of targets) {
      expect(await react(ana, true, "love", target)).toBe("missing");
      expect(await react(ana, false, "love", target)).toBe("missing");
    }
    expect(await store.reactionsSince(RECORD.id, 0)).toEqual([]);
  });

  it("answers locked on a resolved comment and its replies, on and off", async () => {
    await react(ana);
    await store.upsertComment(RECORD.id, { ...COMMENT, status: "resolved" }, "owner");
    expect(await react(ben)).toBe("locked");
    expect(await react(ben, true, "love", ON_REPLY)).toBe("locked");
    expect(await react(ana, false)).toBe("locked");
    expect(await names()).toEqual(["Guest 1"]);
  });

  it("refuses a new row once the link holds `cap`, taken-back ones counted, but revives its own", async () => {
    expect(await react(ana, true, "love", ON_COMMENT, 2)).toBe("set");
    expect(await react(ana, false, "love", ON_COMMENT, 2)).toBe("set");
    expect(await react(ben, true, "love", ON_COMMENT, 2)).toBe("set");
    expect(await react(cleo, true, "love", ON_COMMENT, 2)).toBe("full");
    expect(await react(ana, true, "hmm", ON_COMMENT, 2)).toBe("full");
    expect(await react(ana, true, "love", ON_COMMENT, 2)).toBe("set");
    expect(await names()).toEqual(["Guest 2", "Guest 1"]);
  });

  it("numbers unnamed guests per link, each keeping theirs, and never gives one twice", async () => {
    await react(ana);
    await react(ben);
    await react(ana, true, "wow", ON_REPLY);
    expect(await names("wow", ON_REPLY)).toEqual(["Guest 1"]);
    // Every row goes with the comment, the highest number's included: the next is still new.
    await store.deleteComments(RECORD.id, [COMMENT.id]);
    expect(await store.reactionsSince(RECORD.id, 0)).toEqual([]);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await react(cleo);
    await react(ana);
    expect(await names()).toEqual(["Guest 3", "Guest 4"]);
  });

  it("takes a name, renaming the guest's other live rows, and keeps it when they send none", async () => {
    await react(ana);
    await react(ana, true, "hmm");
    await react(ana, true, "wow");
    await react(ana, false, "wow");
    expect(await react({ key: ana.key, name: "Ana" }, true, "agree")).toBe("set");
    const shown = await seen(null);
    expect([shown?.love, shown?.hmm, shown?.agree].map((entry) => entry?.actors)).toEqual([
      [{ name: "Ana" }],
      [{ name: "Ana" }],
      [{ name: "Ana" }],
    ]);
    // Unnamed again: the name they last gave.
    await react(ana, true, "good");
    expect(await names("good")).toEqual(["Ana"]);
    // The same name again changes nothing; a reaction already on, under a new name, is renamed.
    expect(await react({ key: ana.key, name: "Ana" }, true, "agree")).toBe("same");
    expect(await react({ key: ana.key, name: "Ana B" }, true, "agree")).toBe("set");
    expect(await names("love")).toEqual(["Ana B"]);
  });

  it("renames with a fresh seq for the pull, never a new time, and leaves taken-back rows", async () => {
    await react(ana);
    await react(ana, true, "wow");
    await react(ana, false, "wow");
    const [love, wowOff] = await store.reactionsSince(RECORD.id, 0);
    const before = Math.max(love?.seq ?? 0, wowOff?.seq ?? 0);
    await react({ key: ana.key, name: "Ana" }, true, "hmm");
    const after = await store.reactionsSince(RECORD.id, before);
    expect(after.map((row) => [row.reaction, row.name])).toEqual([
      ["hmm", "Ana"],
      ["love", "Ana"],
    ]);
    const renamed = after.find((row) => row.reaction === "love");
    expect(renamed?.at).toBe(love?.at);
    expect(renamed?.seq).toBeGreaterThan(before);
  });

  it("pulls every row changed after `since`, taken-back ones included, in seq order", async () => {
    await react(ana);
    await react(ben, true, "hmm", ON_REPLY);
    const [first] = await store.reactionsSince(RECORD.id, 0);
    await react(ana, false);
    const pulled = await store.reactionsSince(RECORD.id, first?.seq ?? 0);
    expect(pulled).toEqual([
      {
        seq: expect.any(Number) as number,
        commentId: COMMENT.id,
        replyId: REPLY.id,
        reaction: "hmm",
        key: ben.key,
        name: "Guest 2",
        removed: false,
        at: expect.any(Number) as number,
      },
      {
        seq: expect.any(Number) as number,
        commentId: COMMENT.id,
        replyId: null,
        reaction: "love",
        key: ana.key,
        name: "Guest 1",
        removed: true,
        at: first?.at,
      },
    ]);
    expect(pulled[0]?.seq).toBeLessThan(pulled[1]?.seq ?? 0);
    expect(await store.reactionsSince(RECORD.id, pulled[1]?.seq ?? 0)).toEqual([]);
  });

  it("goes with its reply, its comment, and its share", async () => {
    await react(ana);
    await react(ana, true, "love", ON_REPLY);
    await store.deleteReplies(RECORD.id, [REPLY.id]);
    expect((await store.reactionsSince(RECORD.id, 0)).map((row) => row.replyId)).toEqual([null]);
    await store.deleteComments(RECORD.id, [COMMENT.id]);
    expect(await store.reactionsSince(RECORD.id, 0)).toEqual([]);
    await store.upsertComment(RECORD.id, COMMENT, "owner");
    await react(ana);
    await store.remove(RECORD.id);
    expect(await store.reactionsSince(RECORD.id, 0)).toEqual([]);
    expect(await store.reactions(RECORD.id, ana.key)).toEqual(new Map());
  });

  it("writes under the review lock the service takes", async () => {
    const outcome = await store.withReviewLock(RECORD.id, (_current, locked) =>
      locked.setClientReaction(RECORD.id, ON_COMMENT, "love", ana, true, CAP, 1),
    );
    expect(outcome).toBe("set");
    expect(await names()).toEqual(["Guest 1"]);
  });
});
