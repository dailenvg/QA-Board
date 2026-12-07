import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshSchema, TEST_DATABASE_URL, waitForLockWaits } from "@/test/postgres";
import { STATE } from "@/test/share-fixture";
import { addFolder, NOW, seat, TEST_AUTH_SECRET, URL_PROJECT } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { migrate } from "../share/migrate";
import { createPostgresStore } from "../share/postgres-store";
import { createShare } from "../share/service";
import { addComment } from "./comments";
import { createProject } from "./projects";
import { mirrorLinkReactions } from "./reactions";
import { attachShare } from "./share-links";

/**
 * Members' cursor PATCHes mirroring one review link's guest reactions at once (§6), on several
 * connections, which PGlite can't run (it has one): set TEST_DATABASE_URL to a throwaway local
 * Postgres. Runs take turns per link and read the link and the watermark only once it's theirs,
 * so they converge on what the link holds, with no duplicate-key error and nothing skipped.
 */
describe.skipIf(!TEST_DATABASE_URL)("mirroring a link's reactions at once, on Postgres", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;
  let db: Database;
  let worlds = 0;

  beforeAll(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    fresh = await freshSchema(TEST_DATABASE_URL as string, 8);
    db = fresh.db;
    await migrate(db);
  });

  afterAll(async () => {
    await fresh.close();
  });

  /** A workspace whose project's review link holds the team's comment c-1. */
  async function world(): Promise<{ workspaceId: string; projectId: string; shareId: string }> {
    worlds += 1;
    const owner = await seat(db, `reactions-${worlds}`);
    const { workspaceId } = owner;
    const projectId = `rx${worlds}`;
    await addFolder(db, workspaceId);
    await createProject(db, workspaceId, URL_PROJECT(projectId), NOW);
    const comment = { id: "c-1", x: 1, y: 1, body: "Hi", author: "Ana", status: "active" as const };
    await addComment(db, workspaceId, projectId, comment, owner.userId, NOW);
    const created = await createShare(
      { store: createPostgresStore(db), blobs: inlineBackend },
      STATE,
      NOW,
    );
    const { shareId, token, ownerKey } = created;
    await db.transaction((tx) =>
      attachShare(tx, workspaceId, projectId, { shareId, token, ownerKey }, NOW, TEST_AUTH_SECRET),
    );
    return { workspaceId, projectId, shareId };
  }

  /** `count` guests' live reactions on c-1, actors `from` onwards. */
  const guestsReact = (shareId: string, from: number, count: number) =>
    db.query(
      `INSERT INTO squint_share_reactions (share_id, comment_id, reaction, actor_key, actor_name)
       SELECT $1, 'c-1', 'love', 'g' || lpad(n::text, 22, '0'), 'Guest ' || n
       FROM generate_series($2::int, $2::int + $3::int - 1) AS n`,
      [shareId, from, count],
    );

  /** Whether the workspace holds exactly the link's live reactions, and the watermark its end. */
  async function converged(shareId: string, projectId: string): Promise<void> {
    const { rows: link } = await db.query<{ actor_key: string }>(
      `SELECT actor_key FROM squint_share_reactions
       WHERE share_id = $1 AND NOT removed ORDER BY actor_key`,
      [shareId],
    );
    const { rows: copied } = await db.query<{ actor_key: string }>(
      `SELECT actor_key FROM comment_reactions
       WHERE project_id = $1 AND source_share_id = $2 ORDER BY actor_key`,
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
  }

  it("two runs waiting on the link's turn both read it as it is once theirs", async () => {
    const { workspaceId, projectId, shareId } = await world();
    await guestsReact(shareId, 1, 20);

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let taken: () => void = () => {};
    const locked = new Promise<void>((resolve) => (taken = resolve));
    const holding = db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `squint:reactions:${shareId}`,
      ]);
      taken();
      await gate;
    });
    await locked;

    const runs = [
      mirrorLinkReactions(db, workspaceId, projectId),
      mirrorLinkReactions(db, workspaceId, projectId),
    ];
    await waitForLockWaits(fresh, 2);
    // While both wait: a guest takes one back and another reacts.
    await db.query(
      `UPDATE squint_share_reactions SET removed = true, seq = nextval('squint_share_seq')
       WHERE share_id = $1 AND actor_key = 'g' || lpad('3', 22, '0')`,
      [shareId],
    );
    await guestsReact(shareId, 21, 1);
    release();
    await holding;
    await Promise.all(runs);
    await converged(shareId, projectId);
  });

  it("many runs at once converge, with no duplicate key and nothing skipped", async () => {
    const { workspaceId, projectId, shareId } = await world();
    await guestsReact(shareId, 1, 300);
    const runs = Array.from({ length: 6 }, () => mirrorLinkReactions(db, workspaceId, projectId));
    await guestsReact(shareId, 301, 50);
    await Promise.all(runs);
    await mirrorLinkReactions(db, workspaceId, projectId);
    await converged(shareId, projectId);
  });
});
