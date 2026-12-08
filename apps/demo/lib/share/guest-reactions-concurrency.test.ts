import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshSchema, TEST_DATABASE_URL, waitForLockWaits } from "@/test/postgres";
import { REPLY, STATE } from "@/test/share-fixture";
import { addFolder, NOW, seat, TEST_AUTH_SECRET, URL_PROJECT } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import type { Queryable } from "./migrate";
import { addComment } from "../workspace/comments";
import { createProject } from "../workspace/projects";
import { mirrorLinkReactions } from "../workspace/reactions";
import { attachShare } from "../workspace/share-links";
import { inlineBackend } from "./blob-backend";
import { migrate } from "./migrate";
import { createPostgresStore } from "./postgres-store";
import { reactorKey } from "./reactor-cookie";
import type { ShareServices } from "./server";
import { applyChanges, createShare, setClientReaction } from "./service";
import type { ShareRecord, ShareState } from "./types";

/**
 * Guests reacting on one review link while a member's cursor PATCH mirrors it (§6), on several
 * connections, which PGlite can't run (it has one): set TEST_DATABASE_URL to a throwaway local
 * Postgres. Guests' transactions only take the share's row FOR SHARE, so they can overlap; each
 * holds the link's reactions lock from its first seq until it commits, so link rows commit in seq
 * order and the mirror's watermark never passes one still in flight. A guest's write Postgres
 * aborts in a deadlock with an owner's push runs once more.
 */
describe.skipIf(!TEST_DATABASE_URL)("guests reacting while the mirror runs, on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;
  let services: ShareServices;
  let worlds = 0;

  beforeAll(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    fresh = await freshSchema(TEST_DATABASE_URL as string, 10);
    db = fresh.db;
    await migrate(db);
    services = { store: createPostgresStore(db), blobs: inlineBackend };
  });

  afterAll(async () => {
    await fresh.close();
  });

  /** A workspace whose project's review link holds the team's comment c-1, and `state`. */
  async function world(
    state: ShareState = STATE,
  ): Promise<{ workspaceId: string; projectId: string; share: ShareRecord }> {
    worlds += 1;
    const owner = await seat(db, `guest-reactions-${worlds}`);
    const { workspaceId } = owner;
    const projectId = `gr${worlds}`;
    await addFolder(db, workspaceId);
    await createProject(db, workspaceId, URL_PROJECT(projectId), NOW);
    const comment = { id: "c-1", x: 1, y: 1, body: "Hi", author: "Ana", status: "active" as const };
    await addComment(db, workspaceId, projectId, comment, owner.userId, NOW);
    const created = await createShare(services, state, Date.now());
    const { shareId, token, ownerKey } = created;
    await db.transaction((tx) =>
      attachShare(tx, workspaceId, projectId, { shareId, token, ownerKey }, NOW, TEST_AUTH_SECRET),
    );
    const share = await services.store.byId(shareId);
    if (!share) throw new Error("no share");
    return { workspaceId, projectId, share };
  }

  /**
   * `db`, whose first statement matching `stops` in a transaction waits for `release` before it
   * runs (`reached` resolves once it waits), and how many transactions it opened.
   */
  function stopping(stops: (text: string) => boolean) {
    let stopped = false;
    let reachedIt: () => void = () => {};
    const reached = new Promise<void>((resolve) => (reachedIt = resolve));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let transactions = 0;
    const inner = (tx: Queryable): Queryable => ({
      async query(text, params) {
        if (!stopped && stops(text)) {
          stopped = true;
          reachedIt();
          await gate;
        }
        return tx.query(text, params);
      },
    });
    const stoppingDb: Database = {
      query: (text, params) => db.query(text, params),
      transaction(run) {
        transactions += 1;
        return db.transaction((tx) => run(inner(tx)));
      },
    };
    return { db: stoppingDb, reached, release, transactions: () => transactions };
  }

  /** A new guest's key, as their reactor cookie's hash makes it. */
  const newGuest = () => reactorKey(randomBytes(32).toString("base64url"));

  /** A guest's reaction on c-1, through the service, as the route makes it. */
  const guestReacts = (
    share: ShareRecord,
    key: string,
    reaction: "love" | "wow" = "love",
    name?: string,
  ) =>
    setClientReaction(
      services,
      share,
      { commentId: "c-1", replyId: null },
      reaction,
      true,
      { key, name },
      Date.now(),
    );

  /** Whether the workspace holds exactly the link's live reactions, and the watermark its end. */
  async function converged(shareId: string, projectId: string): Promise<number> {
    const { rows: link } = await db.query<{ actor_key: string; reaction: string }>(
      `SELECT actor_key, reaction FROM squint_share_reactions
       WHERE share_id = $1 AND NOT removed ORDER BY actor_key, reaction`,
      [shareId],
    );
    const { rows: copied } = await db.query<{ actor_key: string; reaction: string }>(
      `SELECT actor_key, reaction FROM comment_reactions
       WHERE project_id = $1 AND source_share_id = $2 ORDER BY actor_key, reaction`,
      [projectId, shareId],
    );
    expect(copied).toEqual(link);
    const { rows: marks } = await db.query<{ through: string; last: string }>(
      `SELECT mirror.through,
         (SELECT max(seq) FROM squint_share_reactions WHERE share_id = $1) AS last
       FROM squint_share_reaction_mirror AS mirror WHERE mirror.share_id = $1`,
      [shareId],
    );
    expect(Number(marks[0]?.through)).toBe(Number(marks[0]?.last));
    return link.length;
  }

  it("a guest's write in flight holds back another guest's and the mirror until it commits", async () => {
    const { workspaceId, projectId, share } = await world();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let written: () => void = () => {};
    const inFlight = new Promise<void>((resolve) => (written = resolve));
    // The first guest's transaction takes its seq, then stays open.
    const first = services.store.withReviewLock(share.id, async (_current, locked) => {
      const outcome = await locked.setClientReaction(
        share.id,
        { commentId: "c-1", replyId: null },
        "love",
        { key: newGuest(), name: "Cleo" },
        true,
        10_000,
        Date.now(),
      );
      written();
      await gate;
      return outcome;
    });
    await inFlight;
    // Another guest, then a mirror run: both wait for the link's reactions lock. Both guests are
    // named, so neither takes the "Guest N" counter's row, which would hold the others back too.
    const second = guestReacts(share, newGuest(), "love", "Dana");
    const mirror = mirrorLinkReactions(db, workspaceId, projectId);
    await waitForLockWaits(fresh, 2);
    release();
    expect(await first).toBe("set");
    expect((await second).ok).toBe(true);
    await mirror;
    // Whichever ran first, one more run finds both, and nothing was passed over.
    await mirrorLinkReactions(db, workspaceId, projectId);
    expect(await converged(share.id, projectId)).toBe(2);
  });

  it("a guest reacting on a reply the owner's push deletes with its comment: the deadlock's loser runs again", async () => {
    const { share } = await world({ ...STATE, replies: [REPLY] });
    // The guest holds c-1 (FOR KEY SHARE) and stops before locking r-1.
    const guestDb = stopping((text) => /FROM squint_share_replies[\s\S]*FOR KEY SHARE/.test(text));
    const guestStore = createPostgresStore(guestDb.db);
    const guest = setClientReaction(
      { store: guestStore, blobs: inlineBackend },
      share,
      { commentId: "c-1", replyId: "r-1" },
      "love",
      true,
      { key: newGuest() },
      Date.now(),
    );
    await guestDb.reached;
    // The push deletes r-1, then stops before deleting c-1 (replies go first, `writeChanges`).
    const pushDb = stopping((text) => text.startsWith("DELETE FROM squint_share_comments"));
    const push = applyChanges(
      { store: createPostgresStore(pushDb.db), blobs: inlineBackend },
      share,
      {
        snapshots: [],
        comments: [],
        replies: [],
        deleteSnapshots: [],
        deleteComments: ["c-1"],
        deleteReplies: ["r-1"],
        cursor: Number.MAX_SAFE_INTEGER,
      },
      Date.now(),
    );
    await pushDb.reached;
    // The guest waits on r-1 first, so its deadlock check runs first: Postgres aborts it, not
    // the push, once the push waits on c-1.
    guestDb.release();
    await waitForLockWaits(fresh, 1);
    pushDb.release();
    expect(await push).toMatchObject({ ok: true });
    // Its second run waits for the push to commit, then finds c-1 gone: 404, as for any target
    // deleted first.
    expect(await guest).toEqual({ ok: false, status: 404, error: "not-found" });
    expect(guestDb.transactions()).toBe(2);
    const { rows } = await db.query("SELECT 1 FROM squint_share_reactions WHERE share_id = $1", [
      share.id,
    ]);
    expect(rows).toEqual([]);
  });

  it("many guests and mirror runs at once leave nothing skipped", async () => {
    const { workspaceId, projectId, share } = await world();
    const guests = Array.from({ length: 12 }, newGuest);
    const writes = guests.flatMap((key) => [
      guestReacts(share, key),
      guestReacts(share, key, "wow"),
    ]);
    const runs = Array.from({ length: 4 }, () => mirrorLinkReactions(db, workspaceId, projectId));
    const outcomes = await Promise.all(writes);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    await Promise.all(runs);
    await mirrorLinkReactions(db, workspaceId, projectId);
    expect(await converged(share.id, projectId)).toBe(24);
    // Every unnamed guest got a number of their own.
    const { rows } = await db.query<{ numbers: number }>(
      `SELECT count(DISTINCT guest_number)::int AS numbers FROM squint_share_reactions
       WHERE share_id = $1`,
      [share.id],
    );
    expect(rows[0]?.numbers).toBe(12);
  });
});
