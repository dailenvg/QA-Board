import { describe, expect, it } from "vitest";
import { COMMENT, JPEG, PNG, REPLY, REPLY_CAPS, SNAPSHOT, STATE } from "@/test/share-fixture";
import { inlineBackend } from "./blob-backend";
import { createMemoryStore } from "./memory-store";
import { DELETION_NOTICE_MS, RETENTION_MS } from "./retention";
import { changeSchema, clientCommentSchema, SHARE_LIMITS } from "./schemas";
import { batchChange, diffState } from "../share-client/diff";
import type { ShareServices } from "./server";
import type { CreatedShare, ShareRecord, ShareState } from "./types";
import {
  addClientComment,
  addClientReply,
  captureForClient,
  clientShare,
  clientView,
  createShare,
  editClientComment,
  ownerShare,
  pullChanges,
  applyChanges,
  shareManifest,
  putOwnerBlob,
  readBlob,
  revokeShare,
} from "./service";

/** The owner's whole state, sent the way the browser does: diffed and batched. */
async function pushState(
  services: ShareServices,
  share: ShareRecord,
  state: ShareState,
  cursor: number,
  now: number,
) {
  const manifest = await shareManifest(services.store, share);
  for (const batch of batchChange(diffState(state, manifest), cursor)) {
    const applied = await applyChanges(services, share, batch, now);
    if (!applied.ok) return applied;
  }
  return { ok: true as const };
}

async function shared() {
  const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
  const created = await createShare(services, STATE, 100);
  const share = await ownerShare(services.store, created.shareId, created.ownerKey, 100);
  if (!share) throw new Error("no share");
  return { services, created, share };
}

/** A guest's token: the memory store has no team, so it never shows in a view. */
const GUEST_TOKEN = "guest-token";

const clientComment = (id: string) => ({ id, x: 5, y: 5, body: "From the client", author: "Cleo" });

describe("access", () => {
  it("opens a share by owner key or by token, never the other way round", async () => {
    const { services, created } = await shared();
    const { store } = services;
    expect(await ownerShare(store, created.shareId, created.ownerKey, 100)).not.toBeNull();
    expect(await clientShare(store, created.token, 100)).not.toBeNull();
    expect(await ownerShare(store, created.shareId, created.token, 100)).toBeNull();
    expect(await ownerShare(store, created.shareId, null, 100)).toBeNull();
    expect(await ownerShare(store, "other", created.ownerKey, 100)).toBeNull();
    expect(await clientShare(store, created.ownerKey, 100)).toBeNull();
    expect(await clientShare(store, "short", 100)).toBeNull();
  });

  it("forgets a revoked share entirely", async () => {
    const { services, created, share } = await shared();
    await putOwnerBlob(services, share, "crop:c-1", PNG);
    await revokeShare(services, share);
    expect(await clientShare(services.store, created.token, 100)).toBeNull();
    expect(await ownerShare(services.store, created.shareId, created.ownerKey, 100)).toBeNull();
  });
});

describe("owner push and pull", () => {
  it("asks for the blobs its data points at", async () => {
    const { created } = await shared();
    expect(created.missingBlobs).toEqual(["crop:c-1", "snapshot:snap-1"]);
  });

  it("keeps client comments the owner hasn't pulled, and deletes pulled ones it left out", async () => {
    const { services, share } = await shared();
    await addClientComment(services, share, clientComment("k-1"), null, 200);
    const unseen = await pullChanges(services.store, share, 0);
    expect(unseen.comments.map((comment) => comment.id)).toEqual(["k-1"]);

    // Pushed before pulling: the client comment survives.
    await pushState(services, share, STATE, 0, 300);
    expect(
      (await clientView(services.store, share, GUEST_TOKEN)).comments.map((c) => c.id),
    ).toEqual(["c-1", "k-1"]);

    // Pushed after pulling, without it: the owner deleted it.
    await pushState(services, share, STATE, unseen.cursor, 400);
    expect(
      (await clientView(services.store, share, GUEST_TOKEN)).comments.map((c) => c.id),
    ).toEqual(["c-1"]);
  });

  it("keeps a client's words and status from a push, and only reports additions after the cursor", async () => {
    const { services, share } = await shared();
    await addClientComment(services, share, clientComment("k-1"), null, 200);
    const first = await pullChanges(services.store, share, 0);
    // A stale tab: other words, resolved, by another name. Only the server's resolve counts.
    const pushed = {
      ...clientComment("k-1"),
      body: "Words the client never wrote",
      author: "Someone else",
      status: "resolved" as const,
      createdAt: 200,
      updatedAt: 200,
      resolvedAt: 500,
    };
    await pushState(services, share, { ...STATE, comments: [COMMENT, pushed] }, first.cursor, 500);
    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(view.comments.find((c) => c.id === "k-1")).toEqual({
      ...clientComment("k-1"),
      status: "active",
      createdAt: 200,
      updatedAt: 200,
    });
    expect(await pullChanges(services.store, share, first.cursor)).toEqual({
      snapshots: [],
      comments: [],
      replies: [],
      reactions: [],
      cursor: first.cursor,
      expiresAt: first.expiresAt,
    });
  });

  it("drops blobs nothing points at any more", async () => {
    const { services, share } = await shared();
    await putOwnerBlob(services, share, "crop:c-1", PNG);
    await pushState(services, share, { ...STATE, comments: [] }, 0, 200);
    expect(await readBlob(services, share, "crop:c-1")).toBeNull();
  });
});

describe("mentions", () => {
  it("never reach a guest's view, even from a push or a post that carries them", async () => {
    const { services, share } = await shared();
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    const pushed = changeSchema.parse({
      ...diffState(
        {
          ...STATE,
          comments: [{ ...COMMENT, body: "@Ben, see this", mentions: [key] } as typeof COMMENT],
          replies: [{ ...REPLY, mentions: [key] } as typeof REPLY],
        },
        await shareManifest(services.store, share),
      ),
      cursor: 0,
    });
    expect(await applyChanges(services, share, pushed, 200)).toMatchObject({ ok: true });
    // A guest's post loses the field at the door, as the route parses it.
    expect(
      clientCommentSchema.parse({ ...clientComment("k-1"), mentions: [key] }),
    ).not.toHaveProperty("mentions");
    await addClientComment(services, share, clientComment("k-1"), null, 300);
    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(view.comments.find((comment) => comment.id === COMMENT.id)?.body).toBe("@Ben, see this");
    expect(JSON.stringify(view)).not.toMatch(/mentions|AAAAAAAAAA/);
  });
});

describe("assignees", () => {
  it("never reach a guest's view, even from a push that carries one (D28)", async () => {
    const { services, share } = await shared();
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    const pushed = changeSchema.parse({
      ...diffState(
        { ...STATE, comments: [{ ...COMMENT, assignee: key } as typeof COMMENT] },
        await shareManifest(services.store, share),
      ),
      cursor: 0,
    });
    expect(await applyChanges(services, share, pushed, 200)).toMatchObject({ ok: true });
    await addClientComment(services, share, clientComment("k-1"), null, 300);
    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(view.comments.map((comment) => comment.id)).toContain(COMMENT.id);
    expect(JSON.stringify(view)).not.toMatch(/assignee|AAAAAAAAAA/);
  });
});

describe("browser details", () => {
  const INFO = {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1440, height: 900 },
    dpr: 2,
  };

  it("go to the owner's pull with the guest's comment, and nowhere else", async () => {
    const { services, share } = await shared();
    const before = await shareManifest(services.store, share);
    await addClientComment(
      services,
      share,
      { ...clientComment("k-1"), clientInfo: INFO },
      null,
      200,
    );
    const pulled = await pullChanges(services.store, share, 0);
    expect(pulled.comments).toEqual([
      {
        ...clientComment("k-1"),
        status: "active",
        createdAt: 200,
        updatedAt: 200,
        clientInfo: INFO,
      },
    ]);

    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(JSON.stringify(view)).not.toContain("clientInfo");
    expect(JSON.stringify(view)).not.toContain(INFO.userAgent);

    // The manifest digests the comment itself, the same as one posted without details.
    const manifest = await shareManifest(services.store, share);
    const plain = await shared();
    await addClientComment(plain.services, plain.share, clientComment("k-1"), null, 200);
    expect(manifest.comments).toEqual(
      (await shareManifest(plain.services.store, plain.share)).comments,
    );
    expect(manifest.comments).toHaveLength(before.comments.length + 1);
  });

  it("aren't sent back to the guest who posted", async () => {
    const { services, share } = await shared();
    const posted = await addClientComment(
      services,
      share,
      { ...clientComment("k-1"), clientInfo: INFO },
      null,
      200,
    );
    expect(posted.ok && posted.value).not.toHaveProperty("clientInfo");
  });
});

describe("priority", () => {
  it("a guest's pick goes with their comment to the link, their view and the owner's pull", async () => {
    const { services, share } = await shared();
    const posted = await addClientComment(
      services,
      share,
      { ...clientComment("k-1"), priority: "must" },
      null,
      200,
    );
    expect(posted.ok && posted.value).toMatchObject({ priority: "must" });
    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(view.comments.find((c) => c.id === "k-1")).toMatchObject({ priority: "must" });
    const pulled = await pullChanges(services.store, share, 0);
    expect(pulled.comments).toEqual([expect.objectContaining({ id: "k-1", priority: "must" })]);
  });

  it("the team's change on a client's comment reaches the link, and a push without one clears it (D26)", async () => {
    const { services, share } = await shared();
    await addClientComment(
      services,
      share,
      { ...clientComment("k-1"), priority: "nit" },
      null,
      200,
    );
    const { cursor } = await pullChanges(services.store, share, 0);
    const pulled = {
      ...clientComment("k-1"),
      status: "active" as const,
      createdAt: 200,
      updatedAt: 200,
    };
    const guestView = async () =>
      (await clientView(services.store, share, GUEST_TOKEN)).comments.find((c) => c.id === "k-1");
    await pushState(
      services,
      share,
      { ...STATE, comments: [COMMENT, { ...pulled, priority: "must" }] },
      cursor,
      300,
    );
    expect(await guestView()).toMatchObject({ body: "From the client", priority: "must" });
    await pushState(services, share, { ...STATE, comments: [COMMENT, pulled] }, cursor, 400);
    expect(await guestView()).not.toHaveProperty("priority");
    // The team's own comment takes it like the rest of the push.
    await pushState(
      services,
      share,
      { ...STATE, comments: [{ ...COMMENT, priority: "should" }, pulled] },
      cursor,
      500,
    );
    expect(
      (await clientView(services.store, share, GUEST_TOKEN)).comments.find(
        (c) => c.id === COMMENT.id,
      ),
    ).toMatchObject({ priority: "should" });
  });
});

describe("blob rules", () => {
  it("accepts referenced images only, by their real type", async () => {
    const { services, share } = await shared();
    expect(await putOwnerBlob(services, share, "crop:nope", PNG)).toMatchObject({
      ok: false,
      status: 422,
    });
    expect(
      await putOwnerBlob(services, share, "crop:c-1", new TextEncoder().encode("<svg/>")),
    ).toMatchObject({ ok: false, status: 415 });
    expect(await putOwnerBlob(services, share, "snapshot:snap-1", JPEG)).toMatchObject({
      ok: true,
    });
    expect(await readBlob(services, share, "snapshot:snap-1")).toMatchObject({
      contentType: "image/jpeg",
    });
  });

  it("enforces per-kind and per-share size limits", async () => {
    const { services, share } = await shared();
    const big = new Uint8Array(SHARE_LIMITS.blobBytes.crop + 1);
    big.set(PNG);
    expect(await putOwnerBlob(services, share, "crop:c-1", big)).toMatchObject({
      ok: false,
      status: 413,
    });
    const snapshot = new Uint8Array(SHARE_LIMITS.blobBytes.snapshot);
    snapshot.set(JPEG);
    const many = Array.from({ length: 6 }, (_, index) => ({ ...SNAPSHOT, id: `s${index}` }));
    await pushState(services, share, { ...STATE, snapshots: many }, 0, 200);
    const half = SHARE_LIMITS.blobBytes.snapshot / 2;
    const results = [];
    for (const item of many) {
      const key = `snapshot:${item.id}`;
      await putOwnerBlob(services, share, key, snapshot.slice(0, half), { part: 0, parts: 2 });
      results.push(
        (await putOwnerBlob(services, share, key, snapshot.slice(half), { part: 1, parts: 2 })).ok,
      );
    }
    // Five 8 MB snapshots fill the 40 MB share exactly; the sixth is refused.
    expect(results).toEqual([true, true, true, true, true, false]);
  });
});

describe("uploads in parts", () => {
  it("joins parts in order once the last one arrives", async () => {
    const { services, share } = await shared();
    const first = new Uint8Array([...JPEG, 1, 2, 3]);
    const second = new Uint8Array([4, 5, 6]);
    expect(
      await putOwnerBlob(services, share, "snapshot:snap-1", first, { part: 0, parts: 2 }),
    ).toMatchObject({
      ok: true,
      value: { complete: false, size: first.length },
    });
    expect(await readBlob(services, share, "snapshot:snap-1")).toBeNull();
    expect(
      await putOwnerBlob(services, share, "snapshot:snap-1", second, { part: 1, parts: 2 }),
    ).toMatchObject({
      ok: true,
      value: { complete: true, size: first.length + second.length },
    });
    const stored = await readBlob(services, share, "snapshot:snap-1");
    expect([...(stored?.bytes ?? [])]).toEqual([...first, ...second]);
  });

  it("refuses impossible part numbers and oversized totals", async () => {
    const { services, share } = await shared();
    expect(
      await putOwnerBlob(services, share, "crop:c-1", PNG, { part: 2, parts: 2 }),
    ).toMatchObject({ status: 400 });
    // A crop is at most 2 MB, so it never needs more than one 4 MB part.
    expect(
      await putOwnerBlob(services, share, "crop:c-1", PNG, { part: 0, parts: 2 }),
    ).toMatchObject({ status: 400 });
    const big = new Uint8Array(SHARE_LIMITS.transferBytes);
    big.set(JPEG);
    await putOwnerBlob(services, share, "snapshot:snap-1", big, { part: 0, parts: 2 });
    expect(
      await putOwnerBlob(services, share, "snapshot:snap-1", big, { part: 1, parts: 2 }),
    ).toMatchObject({ ok: true });
    const tooBig = await putOwnerBlob(services, share, "snapshot:snap-1", big, {
      part: 2,
      parts: 3,
    });
    expect(tooBig).toMatchObject({ status: 400 });
  });
});

describe("client writes", () => {
  it("marks a client's comment posted without its screenshot for guests, and no other", async () => {
    const { services, share } = await shared();
    const { crop: _crop, ...bare } = COMMENT;
    const ownerWithout = { ...bare, id: "o-bare" };
    await pushState(services, share, { ...STATE, comments: [COMMENT, ownerWithout] }, 0, 150);
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    const onSnapshot = (id: string) => ({ ...clientComment(id), snapshotId: SNAPSHOT.id });
    await addClientComment(services, share, { ...onSnapshot("k-crop"), crop: { rect } }, PNG, 200);
    await addClientComment(services, share, onSnapshot("k-bare"), null, 200);
    // An older website comment on the live page: there was never a screenshot to take.
    await addClientComment(services, share, clientComment("k-live"), null, 200);
    const view = await clientView(services.store, share, GUEST_TOKEN);
    expect(view.comments.map((c) => [c.id, c.screenshotPending ?? false])).toEqual([
      ["c-1", false],
      ["o-bare", false],
      ["k-crop", false],
      ["k-bare", true],
      ["k-live", false],
    ]);
    // Read, never stored: the owner's pull and the manifest see the comment as posted.
    const pulled = await pullChanges(services.store, share, 0);
    expect(pulled.comments.find((c) => c.id === "k-bare")).not.toHaveProperty("screenshotPending");
  });

  it("stores the crop before the row: a full share refuses it for real, every time", async () => {
    const { services, share } = await shared();
    const many = Array.from({ length: 5 }, (_, index) => ({ ...SNAPSHOT, id: `f${index}` }));
    await pushState(services, share, { ...STATE, snapshots: many }, 0, 200);
    const half = SHARE_LIMITS.blobBytes.snapshot / 2;
    const full = new Uint8Array(SHARE_LIMITS.blobBytes.snapshot);
    full.set(JPEG);
    for (const item of many) {
      const key = `snapshot:${item.id}`;
      await putOwnerBlob(services, share, key, full.slice(0, half), { part: 0, parts: 2 });
      await putOwnerBlob(services, share, key, full.slice(half), { part: 1, parts: 2 });
    }
    const input = {
      ...clientComment("k-1"),
      crop: { rect: { x: 0, y: 0, width: 10, height: 10 } },
    };
    for (const _attempt of [1, 2]) {
      expect(await addClientComment(services, share, input, PNG, 300)).toMatchObject({
        ok: false,
        status: 413,
        error: "share-full",
      });
    }
    expect(
      (await clientView(services.store, share, GUEST_TOKEN)).comments.map((c) => c.id),
    ).toEqual(["c-1"]);
  });

  it("adds an active comment once, with its crop", async () => {
    const { services, share } = await shared();
    const input = {
      ...clientComment("k-1"),
      crop: { rect: { x: 0, y: 0, width: 10, height: 10 } },
    };
    const added = await addClientComment(services, share, input, PNG, 200);
    expect(added).toMatchObject({ ok: true, value: { status: "active", createdAt: 200 } });
    expect(await readBlob(services, share, "crop:k-1")).not.toBeNull();
    expect(await addClientComment(services, share, input, PNG, 300)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(await addClientComment(services, share, clientComment("k-2"), PNG, 300)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await addClientComment(
        services,
        share,
        { ...clientComment("k-3"), snapshotId: "nope" },
        null,
        300,
      ),
    ).toMatchObject({ ok: false, status: 422 });
  });

  it("stores a JPEG crop as JPEG", async () => {
    const { services, share } = await shared();
    const input = {
      ...clientComment("k-1"),
      crop: { rect: { x: 0, y: 0, width: 10, height: 10 } },
    };
    expect(await addClientComment(services, share, input, JPEG, 200)).toMatchObject({ ok: true });
    expect(await readBlob(services, share, "crop:k-1")).toMatchObject({
      contentType: "image/jpeg",
    });
  });

  it("captures only the shared project's own address", async () => {
    const { services, share } = await shared();
    const asked: string[] = [];
    const capture = (url: URL, width: number) => {
      asked.push(`${url.href}@${width}`);
      return Promise.resolve({
        body: new Uint8Array(JPEG),
        contentType: "image/jpeg",
        width,
        height: 900,
        scale: 1,
      });
    };
    const added = await captureForClient(services, share, 1024, capture, 200);
    expect(asked).toEqual(["https://acme.example/@1024"]);
    expect(added).toMatchObject({
      ok: true,
      value: { width: 1024, height: 900, sourceUrl: "https://acme.example/" },
    });
    const changes = await pullChanges(services.store, share, 0);
    expect(changes.snapshots).toHaveLength(1);
  });

  it("answers that a partial capture is partial, and stores it like any other", async () => {
    const { services, share } = await shared();
    const capture = (_url: URL, width: number) =>
      Promise.resolve({
        body: new Uint8Array(JPEG),
        contentType: "image/jpeg",
        width,
        height: 900,
        scale: 1,
        partial: true as const,
      });
    const added = await captureForClient(services, share, 1024, capture, 200);
    expect(added).toMatchObject({ ok: true, value: { height: 900, partial: true } });
    const [stored] = (await pullChanges(services.store, share, 0)).snapshots;
    expect(stored).toMatchObject({ height: 900 });
    expect(stored).not.toHaveProperty("partial");
  });

  it("leaves no snapshot without an image when storing the image throws", async () => {
    const { services, share } = await shared();
    const before = await services.store.snapshots(share.id);
    const broken: ShareServices = {
      ...services,
      blobs: { ...inlineBackend, save: () => Promise.reject(new Error("blob store down")) },
    };
    const capture = (_url: URL, width: number) =>
      Promise.resolve({
        body: new Uint8Array(JPEG),
        contentType: "image/jpeg",
        width,
        height: 900,
        scale: 1,
      });
    await expect(captureForClient(broken, share, 1024, capture, 200)).rejects.toThrow(
      "blob store down",
    );
    expect(await services.store.snapshots(share.id)).toEqual(before);
    expect((await pullChanges(services.store, share, 0)).snapshots).toEqual([]);
  });
});

describe("review window", () => {
  const HOUR = 60 * 60 * 1000;
  const capture = (_url: URL, width: number) =>
    Promise.resolve({
      body: new Uint8Array(JPEG),
      contentType: "image/jpeg",
      width,
      height: 900,
      scale: 1,
    });
  const closed = { ok: false, status: 403, error: "review-closed" };

  /** A share created at 100 (`shared()`) with a window of `hours`, and when that ends. */
  async function windowed(hours: number | null) {
    const { services, share } = await shared();
    const record = { ...share, reviewWindowHours: hours };
    return { services, share: record, deadline: hours === null ? null : 100 + hours * HOUR };
  }

  it("is 72 hours on a new share, and tells clients when it closes", async () => {
    const { services, share } = await shared();
    expect(share.reviewWindowHours).toBe(72);
    expect(await clientView(services.store, share, GUEST_TOKEN)).toMatchObject({
      reviewEndsAt: 100 + 72 * HOUR,
      reviewWindowHours: 72,
    });
  });

  it("doesn't move when the owner pushes updates", async () => {
    const { services, share } = await shared();
    const deadline = 100 + 72 * HOUR;
    await pushState(services, share, { ...STATE, comments: [] }, 0, deadline - 1);
    expect((await clientView(services.store, share, GUEST_TOKEN)).reviewEndsAt).toBe(deadline);
  });

  describe.each([24, 72, 168])("of %i hours", (hours) => {
    it("takes client comments and snapshots until the last moment before the deadline", async () => {
      const { services, share, deadline } = await windowed(hours);
      const last = (deadline ?? 0) - 1;
      expect((await clientView(services.store, share, GUEST_TOKEN)).reviewEndsAt).toBe(deadline);
      expect(
        await addClientComment(services, share, clientComment("k-1"), null, last),
      ).toMatchObject({ ok: true });
      expect(await captureForClient(services, share, 1024, capture, last)).toMatchObject({
        ok: true,
      });
    });

    it("refuses client comments and snapshots from the deadline on, leaving the share readable", async () => {
      const { services, share, deadline } = await windowed(hours);
      const end = deadline ?? 0;
      expect(
        await addClientComment(services, share, clientComment("k-1"), null, end),
      ).toMatchObject(closed);
      let captured = false;
      const watched = (url: URL, width: number) => {
        captured = true;
        return capture(url, width);
      };
      expect(await captureForClient(services, share, 1024, watched, end + 1)).toMatchObject(closed);
      expect(captured).toBe(false);
      const view = await clientView(services.store, share, GUEST_TOKEN);
      expect(view.comments.map((comment) => comment.id)).toEqual(["c-1"]);
      expect(view.snapshots.map((snapshot) => snapshot.id)).toEqual(["snap-1"]);
    });
  });

  it("ends where an Extend moved it, past the window counted from the link's creation", async () => {
    const { services, share } = await shared();
    const extended = { ...share, extendedUntil: 100 + 100 * HOUR };
    const late = 100 + 80 * HOUR;
    expect(await clientView(services.store, extended, GUEST_TOKEN)).toMatchObject({
      reviewEndsAt: 100 + 100 * HOUR,
      reviewWindowHours: 72,
      reviewExtended: true,
    });
    expect(
      await addClientComment(services, extended, clientComment("k-1"), null, late),
    ).toMatchObject({ ok: true });
    expect(
      await addClientComment(services, extended, clientComment("k-2"), null, 100 + 100 * HOUR),
    ).toMatchObject(closed);
  });

  it("refuses every client write while comments are paused, before and after the deadline", async () => {
    const { services, share } = await shared();
    const paused = { ...share, commentsPausedAt: 150 };
    const refused = { ok: false, status: 403, error: "comments-paused" };
    for (const at of [200, 100 + 72 * HOUR]) {
      expect(await addClientComment(services, paused, clientComment("k-1"), null, at)).toEqual(
        refused,
      );
      const reply = { id: "r-1", commentId: "c-1", body: "Yes", author: "Cleo" };
      expect(await addClientReply(services, paused, reply, at)).toEqual(refused);
      expect(await editClientComment(services, paused, "c-1", "x".repeat(43), "No", at)).toEqual(
        refused,
      );
      expect(await captureForClient(services, paused, 1024, capture, at)).toEqual(refused);
    }
    const view = await clientView(services.store, paused, GUEST_TOKEN);
    expect(view).toMatchObject({ commentsPaused: true, reviewExtended: false });
    expect(JSON.stringify(view)).not.toContain('"commentsPausedAt"');
  });

  it("never closes without a limit", async () => {
    const { services, share } = await windowed(null);
    const muchLater = 100 + 365 * 24 * HOUR;
    expect(await clientView(services.store, share, GUEST_TOKEN)).toMatchObject({
      reviewEndsAt: null,
      reviewWindowHours: null,
    });
    expect(
      await addClientComment(services, share, clientComment("k-1"), null, muchLater),
    ).toMatchObject({ ok: true });
    expect(await captureForClient(services, share, 1024, capture, muchLater)).toMatchObject({
      ok: true,
    });
  });
});

describe("retention", () => {
  /** Real epoch ms, as `Date.now()` gives: the project on Oct 1, its link on Oct 10. */
  const CREATED = Date.UTC(2026, 9, 1);
  const SHARED = Date.UTC(2026, 9, 10);
  const DAY = 86_400_000;

  /** Every payload that tells a browser when the share is deleted. */
  async function expiries(created: CreatedShare, services: ShareServices) {
    const share = await ownerShare(services.store, created.shareId, created.ownerKey, SHARED);
    if (!share) throw new Error("no share");
    return {
      created: created.expiresAt,
      manifest: (await shareManifest(services.store, share)).expiresAt,
      pull: (await pullChanges(services.store, share, 0)).expiresAt,
      view: (await clientView(services.store, share, GUEST_TOKEN)).expiresAt,
    };
  }

  const everywhere = (expiresAt: number) => ({
    created: expiresAt,
    manifest: expiresAt,
    pull: expiresAt,
    view: expiresAt,
  });

  it("deletes 30 days after the project was created, and says so to owner and client", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const state = { ...STATE, project: { ...STATE.project, createdAt: CREATED } };
    const created = await createShare(services, state, SHARED);
    expect(await expiries(created, services)).toEqual(everywhere(CREATED + RETENTION_MS));
  });

  it("counts from the link when the project doesn't say, or says it in seconds", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const seconds = { ...STATE.project, createdAt: Math.floor(CREATED / 1000) };
    const withoutDate = await createShare(services, STATE, SHARED);
    const inSeconds = await createShare(services, { ...STATE, project: seconds }, SHARED);
    expect(await expiries(withoutDate, services)).toEqual(everywhere(SHARED + RETENTION_MS));
    expect(await expiries(inSeconds, services)).toEqual(everywhere(SHARED + RETENTION_MS));
  });

  it("moves to the project's date once an owner push carries it", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, STATE, SHARED);
    const share = await ownerShare(services.store, created.shareId, created.ownerKey, SHARED + 1);
    if (!share) throw new Error("no share");
    const dated = { ...STATE, project: { ...STATE.project, createdAt: CREATED } };
    await pushState(services, share, dated, 0, SHARED + 1);
    expect((await clientView(services.store, share, GUEST_TOKEN)).expiresAt).toBe(
      SHARED + RETENTION_MS,
    );
    // Routes read the share afresh on every request.
    const reread = await ownerShare(services.store, created.shareId, created.ownerKey, SHARED + 1);
    if (!reread) throw new Error("no share");
    expect((await clientView(services.store, reread, GUEST_TOKEN)).expiresAt).toBe(
      CREATED + RETENTION_MS,
    );
    expect(reread.createdAt).toBe(SHARED);
  });

  it("never deletes sooner than 5 days after the link, so the notice shows that long", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const ancient = { ...STATE.project, createdAt: SHARED - 40 * DAY };
    const created = await createShare(services, { ...STATE, project: ancient }, SHARED);
    expect(await expiries(created, services)).toEqual(everywhere(SHARED + DELETION_NOTICE_MS));
  });

  it("gives 5 days' notice when a push reveals the project is older than the link knew", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, STATE, SHARED);
    const owner = async (now: number) => {
      const share = await ownerShare(services.store, created.shareId, created.ownerKey, now);
      if (!share) throw new Error("no share");
      return share;
    };
    const ancient = { ...STATE, project: { ...STATE.project, createdAt: SHARED - 60 * DAY } };
    const pushedAt = SHARED + 20 * DAY;
    await pushState(services, await owner(pushedAt), ancient, 0, pushedAt);
    const expiresAt = pushedAt + DELETION_NOTICE_MS;
    expect((await clientView(services.store, await owner(pushedAt), GUEST_TOKEN)).expiresAt).toBe(
      expiresAt,
    );
    // A later push keeps the date it already showed.
    const renamed = { ...ancient, project: { ...ancient.project, name: "Renamed" } };
    await pushState(services, await owner(pushedAt + DAY), renamed, 0, pushedAt + DAY);
    expect((await owner(pushedAt + DAY)).expiresAt).toBe(expiresAt);
  });

  it("treats an expired share as gone for owner and client, before the cron deletes it", async () => {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, STATE, SHARED);
    const { store } = services;
    const opened = async (now: number) => ({
      owner: (await ownerShare(store, created.shareId, created.ownerKey, now)) !== null,
      client: (await clientShare(store, created.token, now)) !== null,
    });
    expect(await opened(created.expiresAt - 1)).toEqual({ owner: true, client: true });
    expect(await opened(created.expiresAt)).toEqual({ owner: false, client: false });
    expect(await store.byId(created.shareId)).not.toBeNull();
  });
});

describe("owner changes", () => {
  it("sends nothing when nothing changed, and only what changed otherwise", async () => {
    const { services, share } = await shared();
    const manifest = await shareManifest(services.store, share);
    expect(batchChange(diffState(STATE, manifest), 0)).toEqual([]);
    const edited = { ...STATE, comments: [{ ...COMMENT, body: "Edited" }] };
    const batches = batchChange(diffState(edited, manifest), 0);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.comments.map((c) => c.body)).toEqual(["Edited"]);
    expect(batches[0]?.snapshots).toEqual([]);
  });

  it("keeps every batch small, however large the state", async () => {
    const { services, share } = await shared();
    const comments = Array.from({ length: 300 }, (_, index) => ({
      ...COMMENT,
      id: `big-${index}`,
      body: "x".repeat(SHARE_LIMITS.body),
    }));
    const manifest = await shareManifest(services.store, share);
    const batches = batchChange(diffState({ ...STATE, comments }, manifest), 0);
    expect(batches.length).toBeGreaterThan(2);
    for (const batch of batches) {
      expect(JSON.stringify(batch).length).toBeLessThanOrEqual(SHARE_LIMITS.changeBatchBytes);
    }
    expect((await pushState(services, share, { ...STATE, comments }, 0, 200)).ok).toBe(true);
    expect((await clientView(services.store, share, GUEST_TOKEN)).comments).toHaveLength(300);
  });

  it("refuses changes that would take a share past 1000 comments", async () => {
    const { services, share } = await shared();
    const comments = Array.from({ length: SHARE_LIMITS.comments + 1 }, (_, index) => ({
      ...COMMENT,
      id: `n-${index}`,
    }));
    expect(await pushState(services, share, { ...STATE, comments }, 0, 200)).toMatchObject({
      ok: false,
      status: 413,
      error: "share-full",
    });
  });

  it("caps client additions too: a full share refuses comments and snapshots", async () => {
    const { services, share } = await shared();
    const comments = Array.from({ length: SHARE_LIMITS.comments }, (_, index) => ({
      ...COMMENT,
      id: `n-${index}`,
    }));
    await pushState(services, share, { ...STATE, comments }, 0, 200);
    expect(await addClientComment(services, share, clientComment("k-1"), null, 300)).toMatchObject({
      status: 413,
      error: "share-full",
    });
    const snapshots = Array.from({ length: SHARE_LIMITS.snapshots }, (_, index) => ({
      ...SNAPSHOT,
      id: `m-${index}`,
    }));
    await pushState(services, share, { ...STATE, snapshots, comments }, 0, 300);
    const capture = () => Promise.reject(new Error("must not capture"));
    expect(await captureForClient(services, share, 800, capture, 400)).toMatchObject({
      status: 413,
      error: "share-full",
    });
  });
});

describe("replies", () => {
  const WITH_REPLY: ShareState = { ...STATE, replies: [REPLY] };

  async function withReply() {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, WITH_REPLY, 100);
    const share = await ownerShare(services.store, created.shareId, created.ownerKey, 100);
    if (!share) throw new Error("no share");
    return { services, share };
  }

  const viewReplies = async ({ services, share }: Awaited<ReturnType<typeof withReply>>) =>
    (await clientView(services.store, share, GUEST_TOKEN)).replies;

  const manifestOf = ({ services, share }: Awaited<ReturnType<typeof withReply>>) =>
    shareManifest(services.store, share);
  const emptyChange = () => ({
    snapshots: [],
    comments: [],
    replies: [],
    deleteSnapshots: [],
    deleteComments: [],
    deleteReplies: [],
    cursor: 0,
  });

  /** A guest's reply as the store keeps one: beside its browser details. */
  const clientInfo = { userAgent: "Mozilla/5.0 (Guest)", viewport: { width: 390, height: 844 } };
  async function guestReply(services: ShareServices, share: ShareRecord, id: string) {
    const reply = { ...REPLY, id, author: "Cleo", body: "Thanks!" };
    expect(await services.store.addClientReply(share.id, reply, REPLY_CAPS, clientInfo)).toBe(
      "added",
    );
    return reply;
  }

  it("come with a new link, and its manifest digests them as the owner's browser does", async () => {
    const shared = await withReply();
    expect(await viewReplies(shared)).toEqual([REPLY]);
    const manifest = await shareManifest(shared.services.store, shared.share);
    expect(manifest.replies).toHaveLength(1);
    expect(batchChange(diffState(WITH_REPLY, manifest), 0)).toEqual([]);
    const edited = { ...WITH_REPLY, replies: [{ ...REPLY, body: "Done.", editedAt: 4_000 }] };
    const [batch, ...rest] = batchChange(diffState(edited, manifest), 0);
    expect(rest).toEqual([]);
    expect(batch?.replies.map((reply) => reply.body)).toEqual(["Done."]);
    expect(batch?.comments).toEqual([]);
  });

  it("go after their comments, in one batch or a later one, so a new comment's reply lands", async () => {
    const shared = await withReply();
    const comment = { ...COMMENT, id: "c-2", body: "x".repeat(2000) };
    const reply = { ...REPLY, id: "r-2", commentId: "c-2" };
    const state = { ...WITH_REPLY, comments: [COMMENT, comment], replies: [REPLY, reply] };
    const manifest = await shareManifest(shared.services.store, shared.share);
    const changes = diffState(state, manifest);
    const [one] = batchChange(changes, 0);
    expect(one).toMatchObject({ comments: [comment], replies: [reply] });
    // Room for the comment alone: its reply goes in the next batch.
    const small = batchChange(changes, 0, JSON.stringify({ ...one, replies: [] }).length + 1);
    expect(small.map((batch) => [batch.comments.length, batch.replies.length])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    for (const batch of small) {
      expect((await applyChanges(shared.services, shared.share, batch, 200)).ok).toBe(true);
    }
    expect(await viewReplies(shared)).toEqual([REPLY, reply]);
  });

  it("never outlive their comment, and never land without it", async () => {
    const shared = await withReply();
    const orphan = { ...REPLY, id: "r-2", commentId: "not-shared" };
    const pushed = await pushState(
      shared.services,
      shared.share,
      { ...WITH_REPLY, replies: [REPLY, orphan] },
      0,
      200,
    );
    expect(pushed.ok).toBe(true);
    expect(await viewReplies(shared)).toEqual([REPLY]);
    await pushState(shared.services, shared.share, { ...STATE, comments: [] }, 0, 300);
    expect(await viewReplies(shared)).toEqual([]);
  });

  it("delete the owner's left out, and a client's only once pulled, as comments do", async () => {
    const shared = await withReply();
    const { services, share } = shared;
    const posted = await guestReply(services, share, "k-1");
    const [row] = (await services.store.replies(share.id)).filter((r) => r.item.id === "k-1");
    const seq = row?.seq ?? Infinity;
    // Pushed before pulling, without either: the owner's goes, the client's stays.
    await pushState(services, share, STATE, seq - 1, 200);
    expect(await viewReplies(shared)).toEqual([posted]);
    // Pushed after pulling, without it: the owner deleted it.
    await pushState(services, share, STATE, seq, 300);
    expect(await viewReplies(shared)).toEqual([]);
  });

  it("never change a client's reply, whatever a tab pushes", async () => {
    const shared = await withReply();
    const posted = await guestReply(shared.services, shared.share, "k-1");
    const stale = { ...posted, body: "Words the client never wrote", author: "Someone" };
    const state = { ...WITH_REPLY, replies: [REPLY, stale] };
    expect((await pushState(shared.services, shared.share, state, 0, 200)).ok).toBe(true);
    expect(await viewReplies(shared)).toEqual([REPLY, posted]);
  });

  it("go by the last push: a stale tab brings back a reply deleted in another (R1)", async () => {
    const shared = await withReply();
    await pushState(shared.services, shared.share, STATE, 0, 200);
    expect(await viewReplies(shared)).toEqual([]);
    await pushState(shared.services, shared.share, WITH_REPLY, 0, 300);
    expect(await viewReplies(shared)).toEqual([REPLY]);
  });

  it("refuse a push that would take a link past 5000 replies, deletes counted", async () => {
    const shared = await withReply();
    const replies = Array.from({ length: SHARE_LIMITS.replies }, (_, index) => ({
      ...REPLY,
      id: `n-${index}`,
    }));
    const [leftOut] = batchChange(diffState(STATE, await manifestOf(shared)), 0);
    const full = { ...emptyChange(), replies };
    expect(await applyChanges(shared.services, shared.share, full, 200)).toMatchObject({
      ok: false,
      status: 413,
      error: "share-full",
    });
    expect(await viewReplies(shared)).toEqual([REPLY]);
    // The same replies, with the one there now left out of the push: the link stays at 5000.
    expect(leftOut?.deleteReplies).toEqual(["r-1"]);
    const replacing = { ...full, deleteReplies: leftOut?.deleteReplies ?? [] };
    expect((await applyChanges(shared.services, shared.share, replacing, 200)).ok).toBe(true);
    expect(await viewReplies(shared)).toHaveLength(SHARE_LIMITS.replies);
  });

  it("from a guest come to the owner's pull once, after their comment, with their browser", async () => {
    const shared = await withReply();
    const { services, share } = shared;
    const before = await pullChanges(services.store, share, 0);
    expect(before.replies).toEqual([]);
    const added = await addClientReply(
      services,
      share,
      { id: "k-1", commentId: COMMENT.id, body: "Thanks!", author: "Cleo", clientInfo },
      500,
    );
    expect(added).toEqual({
      ok: true,
      value: { id: "k-1", commentId: COMMENT.id, body: "Thanks!", author: "Cleo", createdAt: 500 },
    });
    const pulled = await pullChanges(services.store, share, before.cursor);
    expect(pulled.replies).toEqual([{ ...(added.ok ? added.value : {}), clientInfo }]);
    expect(pulled.cursor).toBeGreaterThan(before.cursor);
    expect((await pullChanges(services.store, share, pulled.cursor)).replies).toEqual([]);
    // The owner's own replies are never pulled.
    expect(pulled.replies.map((reply) => reply.id)).not.toContain(REPLY.id);
  });

  it("from a guest, pushed back by the owner once pulled, are neither sent again nor pulled again", async () => {
    const shared = await withReply();
    const { services, share } = shared;
    const added = await addClientReply(
      services,
      share,
      { id: "k-1", commentId: COMMENT.id, body: "Thanks!", author: "Cleo" },
      500,
    );
    if (!added.ok) throw new Error(added.error);
    const pulled = await pullChanges(services.store, share, 0);
    // The owner's state now holds it, as the workspace saved it.
    const state = { ...WITH_REPLY, replies: [REPLY, added.value] };
    expect(batchChange(diffState(state, await manifestOf(shared)), pulled.cursor)).toEqual([]);
    expect((await pushState(services, share, state, pulled.cursor, 600)).ok).toBe(true);
    expect((await pullChanges(services.store, share, pulled.cursor)).replies).toEqual([]);
    expect(await viewReplies(shared)).toEqual([REPLY, added.value]);
  });

  it("from a guest go to a link that lacks them, and never again to one that has them, however they differ", async () => {
    const shared = await withReply();
    const posted = await guestReply(shared.services, shared.share, "k-1");
    const settled = new Set(["k-1"]);
    // Read differently than the link holds it: a team push would send it, a client's isn't.
    const stale = { ...posted, author: "Cleo (renamed)" };
    const state = { ...WITH_REPLY, replies: [REPLY, stale] };
    const manifest = await manifestOf(shared);
    expect(diffState(state, manifest).replies).toEqual([stale]);
    expect(diffState(state, manifest, settled).replies).toEqual([]);
    // A new link has none of them: it gets the client's too, as the owner's own row there.
    const fresh = await withReply();
    const [toNew] = batchChange(diffState(state, await manifestOf(fresh), settled), 0);
    expect(toNew?.replies).toEqual([stale]);
    expect((await applyChanges(fresh.services, fresh.share, toNew!, 200)).ok).toBe(true);
    expect(await viewReplies(fresh)).toEqual([REPLY, stale]);
    expect((await pullChanges(fresh.services.store, fresh.share, 0)).replies).toEqual([]);
  });

  it("from a guest stop at the review window's end (D3), and every refusal says why", async () => {
    const shared = await withReply();
    const { services, share } = shared;
    const input = (id: string, commentId = COMMENT.id) => ({
      id,
      commentId,
      body: "Thanks!",
      author: "Cleo",
    });
    const deadline = share.createdAt + 72 * 3_600_000;
    expect(await addClientReply(services, share, input("k-late"), deadline)).toEqual({
      ok: false,
      status: 403,
      error: "review-closed",
    });
    expect(await addClientReply(services, share, input("k-1", "c-unknown"), 500)).toEqual({
      ok: false,
      status: 404,
      error: "not-found",
    });
    expect((await addClientReply(services, share, input("k-1"), 500)).ok).toBe(true);
    expect(await addClientReply(services, share, input("k-1"), 500)).toEqual({
      ok: false,
      status: 409,
      error: "exists",
    });
    await services.store.upsertComment(share.id, { ...COMMENT, status: "resolved" }, "owner");
    expect(await addClientReply(services, share, input("k-2"), 500)).toEqual({
      ok: false,
      status: 409,
      error: "locked",
    });
    await services.store.upsertComment(share.id, COMMENT, "owner");
    for (let index = 2; index < SHARE_LIMITS.repliesPerComment; index += 1) {
      expect((await addClientReply(services, share, input(`k-${index}`), 500)).ok).toBe(true);
    }
    expect(await addClientReply(services, share, input("k-full"), 500)).toEqual({
      ok: false,
      status: 413,
      error: "share-full",
    });
  });

  it("reach the guest without browser details, and a client's says nothing of the team", async () => {
    const shared = await withReply();
    await guestReply(shared.services, shared.share, "k-1");
    const replies = await viewReplies(shared);
    expect(replies.map((reply) => reply.id)).toEqual(["r-1", "k-1"]);
    expect(JSON.stringify(replies)).not.toMatch(/clientInfo|Mozilla|viewport/);
    for (const reply of replies) {
      for (const field of ["team", "authorAvatar", "clientInfo"]) {
        expect(reply).not.toHaveProperty(field);
      }
    }
  });
});

describe("page projects", () => {
  const PAGES: ShareState = {
    project: {
      name: "Mockups",
      source: {
        kind: "pages",
        origin: "image",
        fileName: "home.png",
        pages: [
          { id: "p1", name: "home.png", width: 1200, height: 900 },
          { id: "p2", name: "about.png" },
        ],
      },
    },
    snapshots: [SNAPSHOT],
    comments: [{ ...COMMENT, id: "o-1", snapshotId: undefined, crop: undefined, pageId: "p2" }],
    replies: [],
  };

  async function pagesShared() {
    const services: ShareServices = { store: createMemoryStore(), blobs: inlineBackend };
    const created = await createShare(services, PAGES, 100);
    const share = await ownerShare(services.store, created.shareId, created.ownerKey, 100);
    if (!share) throw new Error("no share");
    return { services, created, share };
  }

  it("asks for every page's image, up to 15 MB each, and drops a removed page's", async () => {
    const { services, created, share } = await pagesShared();
    expect(created.missingBlobs).toEqual(["page:p1", "page:p2", "snapshot:snap-1"]);
    const tooBig = new Uint8Array(SHARE_LIMITS.blobBytes.page + 1);
    tooBig.set(PNG);
    const half = Math.ceil(tooBig.length / 4);
    let last = null;
    for (let part = 0; part < 4; part += 1) {
      last = await putOwnerBlob(
        services,
        share,
        "page:p1",
        tooBig.slice(part * half, (part + 1) * half),
        {
          part,
          parts: 4,
        },
      );
    }
    expect(last).toMatchObject({ ok: false, status: 413 });
    expect(await putOwnerBlob(services, share, "page:p2", PNG)).toMatchObject({ ok: true });
    expect(await readBlob(services, share, "page:p2")).toMatchObject({ contentType: "image/png" });

    const source = PAGES.project.source;
    if (source.kind !== "pages") throw new Error("not pages");
    const onePage = { ...source, pages: source.pages.slice(0, 1) };
    await pushState(
      services,
      share,
      { ...PAGES, project: { ...PAGES.project, source: onePage }, comments: [] },
      0,
      200,
    );
    const updated = await ownerShare(services.store, created.shareId, created.ownerKey, 200);
    if (!updated) throw new Error("no share");
    expect(await readBlob(services, updated, "page:p2")).toBeNull();
  });

  it("accepts a client comment only on one of the project's pages", async () => {
    const { services, share } = await pagesShared();
    const rect = { rect: { x: 0, y: 0, width: 10, height: 10 } };
    const refused = [
      { ...clientComment("k-1") },
      { ...clientComment("k-2"), pageId: "nope" },
      { ...clientComment("k-3"), pageId: "p1", snapshotId: "snap-1" },
    ];
    for (const input of refused) {
      expect(await addClientComment(services, share, input, null, 200)).toMatchObject({
        ok: false,
        status: 422,
        error: "unknown-page",
      });
    }
    // Nothing of a refused comment stays: its id can still be posted on a real page.
    const fixed = { ...clientComment("k-2"), pageId: "p2", crop: rect };
    expect(await addClientComment(services, share, fixed, PNG, 300)).toMatchObject({
      ok: true,
      value: { id: "k-2", pageId: "p2", status: "active" },
    });
    expect(await readBlob(services, share, "crop:k-2")).not.toBeNull();
    const onSnapshot = { ...clientComment("k-4"), snapshotId: "snap-1" };
    expect(await addClientComment(services, share, onSnapshot, null, 300)).toMatchObject({
      ok: true,
    });
    const pulled = await pullChanges(services.store, share, 0);
    expect(pulled.comments.map((comment) => [comment.id, comment.pageId])).toEqual([
      ["k-2", "p2"],
      ["k-4", undefined],
    ]);
  });

  it("refuses a page on a website's comments", async () => {
    const { services, share } = await shared();
    expect(
      await addClientComment(services, share, { ...clientComment("k-1"), pageId: "p1" }, null, 200),
    ).toMatchObject({ ok: false, status: 422, error: "unknown-page" });
  });
});
