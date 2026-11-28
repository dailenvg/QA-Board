import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STATE } from "@/test/share-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { addFolder, NOW, seat, TEST_AUTH_SECRET, URL_PROJECT } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { migrate } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import type { ShareServices } from "../share/server";
import { addClientComment, addClientReply, clientShare, createShare } from "../share/service";
import type { SharedComment } from "../share/types";
import { createProject } from "./projects";
import { attachShare, setCommentsPaused } from "./share-links";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * A guest's write racing a Pause on the same link, which PGlite can't run (it
 * has one connection): set TEST_DATABASE_URL to a throwaway local Postgres.
 * Whichever commits first, nothing lands that the Pause didn't see.
 */
describe.skipIf(!TEST_DATABASE_URL)("Pause racing guests' writes on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;
  let services: ShareServices;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 8);
    db = fresh.db;
    await migrate(db);
    services = { store: createPostgresStore(db), blobs: inlineBackend };
  });

  afterAll(async () => {
    await fresh.close();
  });

  /** A new workspace's project with a link made at `NOW`. */
  async function linked(slug: string) {
    const owner = await seat(db, slug);
    await addFolder(db, owner.workspaceId);
    const projectId = `${slug}-p1`;
    await createProject(db, owner.workspaceId, URL_PROJECT(projectId), NOW);
    const created = await createShare(services, { ...STATE, comments: [], replies: [] }, NOW);
    const { shareId, token, ownerKey } = created;
    await db.transaction((tx) =>
      attachShare(
        tx,
        owner.workspaceId,
        projectId,
        { shareId, token, ownerKey },
        NOW,
        TEST_AUTH_SECRET,
      ),
    );
    const share = await clientShare(services.store, token, NOW);
    if (!share) throw new Error("no share");
    const actor = { userId: owner.userId, workspaceId: owner.workspaceId };
    const setPaused = (paused: boolean) => setCommentsPaused(db, actor, projectId, paused, NOW);
    const onLink = async () =>
      (await services.store.comments(shareId, { includePending: true })).map((row) => row.item.id);
    return { share, shareId, setPaused, onLink };
  }

  const comment = (id: string) => ({ id, x: 1, y: 1, body: "From the client", author: "Cleo" });

  /** Resolves once `count` statements wait on a row lock. */
  async function waitingForRow(count: number) {
    for (;;) {
      const { rows } = await db.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      );
      if ((rows[0]?.waiting ?? 0) >= count) return;
      await pause(10);
    }
  }

  it("refuses a write that waits on a Pause still committing", async () => {
    const { share, shareId, onLink } = await linked("pause-first");
    // The Pause's UPDATE is in, not yet committed: the guest's locked read must wait for it.
    const pausing = await fresh.pool.connect();
    await pausing.query("BEGIN");
    await pausing.query("UPDATE squint_shares SET comments_paused_at = $2 WHERE id = $1", [
      shareId,
      NOW,
    ]);
    // `share` was read before the Pause, as a request already under way has it.
    const posting = addClientComment(services, share, comment("k-1"), null, NOW + 1);
    await waitingForRow(1);
    await pausing.query("COMMIT");
    pausing.release();
    expect(await posting).toEqual({ ok: false, status: 403, error: "comments-paused" });
    expect(await onLink()).toEqual([]);
  });

  it("lets a Pause wait until a write already under way is in", async () => {
    const { share, shareId, setPaused, onLink } = await linked("write-first");
    let entered = () => {};
    const inside = new Promise<void>((done) => {
      entered = done;
    });
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const row: SharedComment = {
      ...comment("k-1"),
      status: "active",
      createdAt: NOW,
      updatedAt: NOW,
    };
    // A guest's write holding the link's row under its share lock, as `whileOpen` runs it.
    const writing = services.store.withReviewLock(shareId, async (current, locked) => {
      expect(current?.commentsPausedAt).toBeUndefined();
      await locked.insertComment(shareId, row, "client");
      entered();
      await held;
    });
    await inside;
    let paused = false;
    const pausing = setPaused(true).then((result) => {
      paused = true;
      return result;
    });
    await waitingForRow(1);
    expect(paused).toBe(false);
    release();
    await writing;
    expect(await pausing).toMatchObject({ ok: true, value: { closure: "comments-paused" } });
    expect(await onLink()).toEqual(["k-1"]);
    // From here on, nothing gets in.
    expect(
      await addClientReply(services, share, { ...reply("r-1"), commentId: "k-1" }, NOW),
    ).toEqual({ ok: false, status: 403, error: "comments-paused" });
  });

  it("lands every write either before the Pause answered, or not at all", async () => {
    const { share, setPaused, onLink } = await linked("burst");
    const ids = Array.from({ length: 12 }, (_, index) => `k-${index}`);
    const posts = ids.map(async (id, index) => {
      await pause(index * 3);
      return addClientComment(services, share, comment(id), null, NOW + 1);
    });
    await pause(15);
    await setPaused(true);
    const afterPause = await onLink();
    const results = await Promise.all(posts);
    // Whatever posted is exactly what the link held once the Pause had answered.
    const posted = ids.filter((_, index) => results[index]?.ok);
    expect(await onLink()).toEqual(afterPause);
    expect([...afterPause].sort()).toEqual([...posted].sort());
    for (const result of results) {
      if (!result.ok) expect(result).toEqual({ ok: false, status: 403, error: "comments-paused" });
    }
  });
});

const reply = (id: string) => ({ id, body: "Yes", author: "Cleo" });
