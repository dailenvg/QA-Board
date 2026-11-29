import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  guestComment,
  guestReply,
  guestSignOff,
  notifyDatabases,
  notifyWorld,
  outbox,
} from "@/test/notify-fixture";
import { COMMENT, REPLY, STATE } from "@/test/share-fixture";
import { NOW, PNG } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import { addClientComment, createShare } from "../share/service";

/**
 * The outbox row is written by the statement that makes a client's item
 * visible, in its transaction: a client's comment without a crop, the confirm
 * of one with a crop, a client's reply, a sign-off. Never a pending insert,
 * never the owner's rows, never while `$notify` is false.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

describe.each(notifyDatabases)("the notify outbox (%s)", (_name, open) => {
  async function database(): Promise<Database> {
    const { db, close } = await open();
    closers.push(close);
    return db;
  }

  it("enqueues a client's comment, reply and sign-off as each commits", async () => {
    const world = await notifyWorld(await database());
    await guestComment(world, "c1");
    await guestReply(world, "r1", "c1");
    const signOffId = await guestSignOff(world);
    expect(await outbox(world.db, world.workspaceId)).toEqual([
      { kind: "comment", item_id: "c1", claimed: false, send_id: null },
      { kind: "reply", item_id: "r1", claimed: false, send_id: null },
      { kind: "sign-off", item_id: signOffId, claimed: false, send_id: null },
    ]);
  });

  it("writes no row for a pending (crop) insert, and one at its confirm", async () => {
    const world = await notifyWorld(await database());
    const { store } = world.services;
    const pending = { ...COMMENT, id: "c-crop" };
    const claim = { claim: randomUUID(), cropKey: `crop:c-crop:${randomUUID()}` };
    expect(await store.insertComment(world.shareId, pending, "client", claim)).toBe(true);
    expect(await outbox(world.db, world.workspaceId)).toEqual([]);
    expect(await store.confirmComment(world.shareId, "c-crop", claim.claim)).toBe(true);
    expect(await outbox(world.db, world.workspaceId)).toEqual([
      { kind: "comment", item_id: "c-crop", claimed: false, send_id: null },
    ]);
    // The whole post, crop and all, through the service: one row.
    await guestComment(
      world,
      "c2",
      { crop: { rect: { x: 0, y: 0, width: 10, height: 10 } } },
      { crop: PNG },
    );
    expect((await outbox(world.db, world.workspaceId)).map((row) => row.item_id)).toEqual([
      "c-crop",
      "c2",
    ]);
  });

  it("writes no row for the owner's comments and replies", async () => {
    const world = await notifyWorld(await database());
    const { store } = world.services;
    await store.upsertComment(world.shareId, COMMENT, "owner");
    await store.insertComment(world.shareId, { ...COMMENT, id: "c-owner" }, "owner");
    await store.upsertReply(world.shareId, REPLY);
    expect(await outbox(world.db, world.workspaceId)).toEqual([]);
  });

  it("enqueues a retried post once", async () => {
    const world = await notifyWorld(await database());
    await guestComment(world, "c1");
    const again = await addClientComment(
      world.services,
      world.share,
      { id: "c1", x: 1, y: 1, body: "Again", author: "Cleo", snapshotId: "snap-1" },
      null,
      NOW + 5000,
    );
    expect(again).toMatchObject({ ok: false, status: 409 });
    expect(await outbox(world.db, world.workspaceId)).toHaveLength(1);
  });

  it("writes nothing while notifications are off, and the posts still go in", async () => {
    const world = await notifyWorld(await database(), { notify: false });
    await guestComment(world, "c1");
    await guestComment(
      world,
      "c2",
      { crop: { rect: { x: 0, y: 0, width: 10, height: 10 } } },
      { crop: PNG },
    );
    await guestReply(world, "r1", "c1");
    await guestSignOff(world);
    expect(await outbox(world.db, world.workspaceId)).toEqual([]);
    expect(await world.services.store.comments(world.shareId)).toHaveLength(2);
  });

  it("writes nothing for a link with no workspace", async () => {
    const db = await database();
    const services = {
      store: createPostgresStore(db, false, { notify: () => true }),
      blobs: inlineBackend,
    };
    const created = await createShare(services, { ...STATE, comments: [] }, NOW);
    const share = await services.store.byId(created.shareId);
    if (!share) throw new Error("no share");
    const input = { id: "c1", x: 1, y: 1, body: "Hi", author: "Cleo", snapshotId: "snap-1" };
    expect((await addClientComment(services, share, input, null, NOW + 1000)).ok).toBe(true);
    const { rows } = await db.query("SELECT 1 FROM guest_notifications");
    expect(rows).toEqual([]);
  });
});
