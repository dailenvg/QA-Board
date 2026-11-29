import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STATE } from "@/test/share-fixture";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { addFolder, NOW, seat, TEST_AUTH_SECRET, URL_PROJECT } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { migrate } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import type { ShareServices } from "../share/server";
import { addClientComment, clientShare, createShare, signOffReview } from "../share/service";
import type { SharedComment } from "../share/types";
import { createProject } from "./projects";
import { attachShare, extendReview, reopenReview, setCommentsPaused } from "./share-links";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Guests finishing a review while others write, pause or reopen it, which
 * PGlite can't run (it has one connection): set TEST_DATABASE_URL to a
 * throwaway local Postgres. One open sign-off per link, and no guest's write
 * lands after the sign-off that closed the link, nor goes uncounted before it.
 */
describe.skipIf(!TEST_DATABASE_URL)("Finish review racing on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;
  let services: ShareServices;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 10);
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
    const proof = { shareId, token, ownerKey };
    const attach = () =>
      db.transaction((tx) =>
        attachShare(tx, owner.workspaceId, projectId, proof, NOW, TEST_AUTH_SECRET),
      );
    await attach();
    const share = await clientShare(services.store, token, NOW);
    if (!share) throw new Error("no share");
    const actor = { userId: owner.userId, workspaceId: owner.workspaceId };
    const finish = (name = "Ana", id = randomUUID()) =>
      signOffReview(services, share, { id, name, note: null }, NOW + 1);
    const onLink = async () =>
      (await services.store.comments(shareId, { includePending: true })).map((row) => row.item.id);
    return { share, shareId, projectId, actor, attach, finish, onLink };
  }

  const comment = (id: string) => ({ id, x: 1, y: 1, body: "From the client", author: "Cleo" });

  /** Resolves once `count` statements wait on a lock. */
  async function waitingForLock(count: number) {
    for (;;) {
      const { rows } = await db.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      );
      if ((rows[0]?.waiting ?? 0) >= count) return;
      await pause(10);
    }
  }

  async function openSignOffs(shareId: string) {
    const { rows } = await db.query<{ name: string }>(
      "SELECT signer_name AS name FROM review_signoffs WHERE share_id = $1 AND reopened_at IS NULL",
      [shareId],
    );
    return rows.map((row) => row.name);
  }

  it("lets one of two Finishes at once win; the other answers 409 with the winner's", async () => {
    const { shareId, finish } = await linked("two-finishes");
    const [ana, ben] = await Promise.all([finish("Ana"), finish("Ben")]);
    const results = [ana, ben];
    const won = results.filter((result) => result.ok);
    const lost = results.filter((result) => !result.ok);
    expect(won).toHaveLength(1);
    expect(won[0]).toMatchObject({ value: { status: 201 } });
    const winner = won[0]?.ok ? won[0].value.signOff.name : "";
    expect(lost).toEqual([
      {
        ok: false,
        status: 409,
        error: "signed-off",
        signOff: expect.objectContaining({ name: winner }) as unknown,
      },
    ]);
    expect(await openSignOffs(shareId)).toEqual([winner]);
  });

  it("answers the same press 200 when its retry races the first try", async () => {
    const { shareId, finish } = await linked("same-press");
    const id = randomUUID();
    const results = await Promise.all([finish("Ana", id), finish("Ana", id)]);
    expect(
      results.map((result) => (result.ok ? result.value.status : result.status)).sort(),
    ).toEqual([200, 201]);
    expect(await openSignOffs(shareId)).toEqual(["Ana"]);
  });

  it("refuses a guest's write that waits on a Finish still committing", async () => {
    const { share, shareId, onLink } = await linked("finish-first");
    // The Finish holds the row and has inserted, not yet committed: the write's locked read
    // waits, then must read the sign-off in a statement whose snapshot starts after that wait.
    const finishing = await fresh.pool.connect();
    await finishing.query("BEGIN");
    await finishing.query("SELECT 1 FROM squint_shares WHERE id = $1 FOR NO KEY UPDATE", [shareId]);
    await finishing.query(
      `INSERT INTO review_signoffs
         (id, workspace_id, project_id, share_id, signer_name, comment_count, open_count)
       SELECT $2, workspace_id, project_id, id, 'Ana', 0, 0 FROM squint_shares WHERE id = $1`,
      [shareId, randomUUID()],
    );
    const posting = addClientComment(services, share, comment("k-1"), null, NOW + 1);
    await waitingForLock(1);
    await finishing.query("COMMIT");
    finishing.release();
    expect(await posting).toEqual({ ok: false, status: 403, error: "signed-off" });
    expect(await onLink()).toEqual([]);
  });

  it("refuses a Pause that waits on a Finish still committing (409 signed-off)", async () => {
    const { shareId, projectId, actor } = await linked("pause-waits");
    // The Finish holds the row and has inserted, not yet committed. The Pause takes the advisory
    // lock, waits for the row, and must read the sign-off only once it has the row.
    const finishing = await fresh.pool.connect();
    await finishing.query("BEGIN");
    await finishing.query("SELECT 1 FROM squint_shares WHERE id = $1 FOR NO KEY UPDATE", [shareId]);
    await finishing.query(
      `INSERT INTO review_signoffs
         (id, workspace_id, project_id, share_id, signer_name, comment_count, open_count)
       SELECT $2, workspace_id, project_id, id, 'Ana', 0, 0 FROM squint_shares WHERE id = $1`,
      [shareId, randomUUID()],
    );
    const pausing = setCommentsPaused(db, actor, projectId, true, NOW + 1);
    await waitingForLock(1);
    await finishing.query("COMMIT");
    finishing.release();
    expect(await pausing).toEqual({ ok: false, reason: "signed-off" });
    const { rows } = await db.query<{ paused: unknown }>(
      "SELECT comments_paused_at AS paused FROM squint_shares WHERE id = $1",
      [shareId],
    );
    expect(rows[0]?.paused).toBeNull();
  });

  it("lets a Finish wait until a write already under way is in, and counts it", async () => {
    const { share, shareId, finish, onLink } = await linked("write-first");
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
    const writing = services.store.withReviewLock(shareId, async (current, locked) => {
      expect(current?.signOff).toBeUndefined();
      await locked.insertComment(shareId, row, "client");
      entered();
      await held;
    });
    await inside;
    let finished = false;
    const finishing = finish().then((result) => {
      finished = true;
      return result;
    });
    await waitingForLock(1);
    expect(finished).toBe(false);
    release();
    await writing;
    expect(await finishing).toMatchObject({
      ok: true,
      value: { status: 201, signOff: { commentCount: 1, openCount: 1 } },
    });
    expect(await onLink()).toEqual(["k-1"]);
    expect(await addClientComment(services, share, comment("k-2"), null, NOW + 2)).toEqual({
      ok: false,
      status: 403,
      error: "signed-off",
    });
  });

  it("counts exactly the comments that landed before the Finish, and refuses the rest", async () => {
    const { share, finish, onLink } = await linked("burst");
    const ids = Array.from({ length: 12 }, (_, index) => `k-${index}`);
    const posts = ids.map(async (id, index) => {
      await pause(index * 3);
      return addClientComment(services, share, comment(id), null, NOW + 1);
    });
    await pause(15);
    const signed = await finish();
    const results = await Promise.all(posts);
    const posted = ids.filter((_, index) => results[index]?.ok);
    expect(signed).toMatchObject({ ok: true, value: { signOff: { commentCount: posted.length } } });
    expect([...(await onLink())].sort()).toEqual([...posted].sort());
    for (const result of results) {
      if (!result.ok) expect(result).toEqual({ ok: false, status: 403, error: "signed-off" });
    }
  });

  it("never deadlocks with a Pause, Extend, Reopen or a re-attach of the link", async () => {
    const { shareId, projectId, actor, attach, finish } = await linked("no-cycle");
    for (let round = 0; round < 6; round += 1) {
      const results = await Promise.allSettled([
        finish(`Guest ${round}`),
        setCommentsPaused(db, actor, projectId, round % 2 === 0, NOW + round),
        extendReview(db, actor, projectId, "24h", NOW + round),
        attach(),
        reopenReview(db, actor, projectId, "24h", NOW + round),
      ]);
      for (const result of results) expect(result.status).toBe("fulfilled");
      // Leave the link open for the next round.
      await reopenReview(db, actor, projectId, "24h", NOW + round);
      await setCommentsPaused(db, actor, projectId, false, NOW + round);
    }
    expect((await openSignOffs(shareId)).length).toBeLessThanOrEqual(1);
  });
});
