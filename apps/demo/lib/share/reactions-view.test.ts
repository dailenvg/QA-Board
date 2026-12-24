import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import {
  cookieHeaderOf,
  guestReacts,
  guestView,
  memberReacts,
  reactionsIn,
  reactionWorld,
  teamComment,
  teamReply,
  type ReactionWorld,
} from "@/test/guest-reactions-fixture";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { COMMENT, REPLY } from "@/test/share-fixture";
import { NOW, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { mirrorLinkReactions } from "../workspace/reactions";
import { toDate } from "../workspace/times";
import { linkTargetKey } from "./link-reaction-summaries";
import { migrate } from "./migrate";

/**
 * What a guest sees of comment reactions on a review link (PR 4a), on PGlite and, with
 * TEST_DATABASE_URL, on Postgres: the link's guests' (1), the team's (2) and earlier links'
 * guests' (3), the last two only on what the link shows of the workspace (`LINK_TARGET`), with
 * names, never keys, and nothing of what the team keeps to itself.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/share/server", async (importOriginal) => {
  const { createPostgresStore } = await import("./postgres-store");
  const { inlineBackend } = await import("./blob-backend");
  return {
    ...(await importOriginal<typeof ShareServerModule>()),
    shareServices: () =>
      Promise.resolve({
        store: createPostgresStore(holder.db as Database),
        blobs: inlineBackend,
      }),
  };
});

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const databases: Array<[string, () => Promise<Database>]> = [
  [
    "PGlite",
    async () => {
      const db = adaptPglite(new PGlite());
      await migrate(db);
      return db;
    },
  ],
  ...(TEST_DATABASE_URL
    ? [
        [
          "Postgres",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string);
            closers.push(() => fresh.close());
            await migrate(fresh.db);
            return fresh.db;
          },
        ] as [string, () => Promise<Database>],
      ]
    : []),
];

describe.each(databases)("reactions a guest sees (%s)", (_name, make) => {
  let world: ReactionWorld;
  let db: Database;
  let token: string;
  let shareId: string;

  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    db = await make();
    holder.db = db;
    world = await reactionWorld(db);
    ({ token, shareId } = world.link);
  });

  /** A guest's comment `id` on the link, posted at `createdAt`. */
  async function linkGuestComment(id: string, createdAt: number) {
    const comment = { ...COMMENT, id, author: "Cleo", createdAt, updatedAt: createdAt };
    expect(await world.store.insertComment(shareId, comment, "client")).toBe(true);
  }

  /** The workspace's copy of a guest's comment `id`, as saving it from a link makes it. */
  async function savedGuestComment(id: string, createdAt: number) {
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, origin, created_at)
       VALUES ('p1', $1, 1, 1, 'Hi', 'Cleo', 'client', $2)`,
      [id, toDate(createdAt)],
    );
  }

  /**
   * A reaction a guest of an earlier link of p1 left on the workspace's `commentId`, timed by the
   * app's clock as every reaction is (the column's default is the database's, which can run
   * ahead of it).
   */
  async function earlierGuestReacted(commentId: string, name: string, replyId?: string) {
    await db.query(
      `INSERT INTO comment_reactions (project_id, comment_id, reply_id, reaction, origin,
         actor_key, actor_name, source_share_id, created_at)
       VALUES ('p1', $1, $2, 'love', 'client', $3, $4, 'an-earlier-link', $5)`,
      [commentId, replyId ?? null, `g${name.padStart(22, "0")}`, name, toDate(Date.now())],
    );
  }

  it("shows the team's reactions on what the link shows, marked team, by their name now", async () => {
    await memberReacts(world.owner, "c-1");
    await memberReacts(world.ben, "c-1", "hmm", "r-1");
    const view = await guestView(token);
    expect(reactionsIn(view, "c-1")).toEqual({
      love: { count: 1, actors: [{ name: "Ana", team: true }], mine: false },
    });
    expect(reactionsIn(view, "r-1")).toEqual({
      hmm: { count: 1, actors: [{ name: "Ben Ito", team: true }], mine: false },
    });
    expect(reactionsIn(view, "c-2")).toBeUndefined();
    // A new name shows at once; an account with none (deleted) shows the one it reacted under.
    await db.query("UPDATE users SET name = 'Ana Ruiz' WHERE id = $1", [world.owner.userId]);
    await db.query("UPDATE users SET name = NULL WHERE id = $1", [world.ben.userId]);
    const renamed = await guestView(token);
    expect(reactionsIn(renamed, "c-1")?.love?.actors).toEqual([{ name: "Ana Ruiz", team: true }]);
    expect(reactionsIn(renamed, "r-1")?.hmm?.actors).toEqual([{ name: "Ben Ito", team: true }]);
  });

  it("puts the team and guests together oldest first; a guest named like a member stays a guest", async () => {
    await memberReacts(world.owner, "c-1");
    const reacted = await guestReacts(
      "PUT",
      token,
      { commentId: "c-1" },
      { body: { name: "Ana" } },
    );
    const cookie = cookieHeaderOf(reacted);
    expect(reactionsIn(await guestView(token, cookie), "c-1")).toEqual({
      love: {
        count: 2,
        actors: [
          { name: "Ana", team: true },
          { name: "Ana", you: true },
        ],
        mine: true,
      },
    });
    // The route answers the same summary.
    expect(((await reacted.json()) as { reactions: unknown }).reactions).toEqual(
      reactionsIn(await guestView(token, cookie), "c-1"),
    );
  });

  it("never shows reactions on a team-only comment or reply, even one the link still holds", async () => {
    await memberReacts(world.owner, "c-2");
    await db.query("UPDATE comments SET team_only = true WHERE id = 'c-2'");
    await teamReply(world.owner, "c-1", "r-team", { teamOnly: true });
    await world.store.upsertReply(shareId, { ...REPLY, id: "r-team" });
    await memberReacts(world.owner, "c-1", "love", "r-team");
    const view = await guestView(token);
    expect(view.comments.map((comment) => comment.id)).toContain("c-2");
    expect(view.replies.map((reply) => reply.id)).toContain("r-team");
    expect(reactionsIn(view, "c-2")).toBeUndefined();
    expect(reactionsIn(view, "r-team")).toBeUndefined();
    // A reply under a team-only comment shows none either.
    await memberReacts(world.owner, "c-1", "wow", "r-1");
    await db.query("UPDATE comments SET team_only = true WHERE id = 'c-1'");
    expect(reactionsIn(await guestView(token), "r-1")).toBeUndefined();
  });

  it("gives a guest comment none of the reactions of a workspace comment with its id", async () => {
    // The team's k-1, and a guest's saved k-2 made at another moment, share ids with guests'.
    await teamComment(world.owner, "k-1");
    await memberReacts(world.owner, "k-1");
    await savedGuestComment("k-2", NOW + 1);
    await memberReacts(world.owner, "k-2");
    await earlierGuestReacted("k-2", "Dana");
    await linkGuestComment("k-1", NOW);
    await linkGuestComment("k-2", NOW);
    const view = await guestView(token);
    expect(reactionsIn(view, "k-1")).toBeUndefined();
    expect(reactionsIn(view, "k-2")).toBeUndefined();
    // The workspace's own copy of the guest's comment, made at the same moment, is it.
    await savedGuestComment("k-3", NOW + 5);
    await memberReacts(world.owner, "k-3");
    await linkGuestComment("k-3", NOW + 5);
    expect(reactionsIn(await guestView(token), "k-3")?.love?.actors).toEqual([
      { name: "Ana", team: true },
    ]);
  });

  it("gives a reply none of the reactions of a workspace reply with its id under another comment", async () => {
    await teamReply(world.owner, "c-2", "r-2");
    await memberReacts(world.owner, "c-2", "love", "r-2");
    await world.store.upsertReply(shareId, { ...REPLY, id: "r-2", commentId: "c-1" });
    expect(reactionsIn(await guestView(token), "r-2")).toBeUndefined();
  });

  it("shows earlier links' guests on targets of this link only, never twice for this link's own", async () => {
    await teamComment(world.owner, "c-3");
    await earlierGuestReacted("c-1", "Dana");
    await earlierGuestReacted("c-1", "Eli", "r-1");
    await earlierGuestReacted("c-3", "Fay");
    const seen = await world.store.reactions(shareId, null);
    expect([...seen.keys()].sort()).toEqual(
      [
        linkTargetKey({ commentId: "c-1", replyId: null }),
        linkTargetKey({ commentId: "c-1", replyId: "r-1" }),
      ].sort(),
    );
    const view = await guestView(token);
    expect(reactionsIn(view, "c-1")?.love?.actors).toEqual([{ name: "Dana" }]);
    expect(reactionsIn(view, "r-1")?.love?.actors).toEqual([{ name: "Eli" }]);
    // This link's guest, once the mirror has copied them in, still shows once.
    const cookie = cookieHeaderOf(await guestReacts("PUT", token, { commentId: "c-1" }));
    await mirrorLinkReactions(db, world.owner.workspaceId, "p1");
    const { rows } = await db.query("SELECT 1 FROM comment_reactions WHERE source_share_id = $1", [
      shareId,
    ]);
    expect(rows).toHaveLength(1);
    expect(reactionsIn(await guestView(token, cookie), "c-1")?.love?.actors).toEqual([
      { name: "Dana" },
      { name: "Guest 1", you: true },
    ]);
  });

  it("never carries a key, a user id or an email", async () => {
    await memberReacts(world.owner, "c-1");
    await memberReacts(world.ben, "c-1", "hmm", "r-1");
    await earlierGuestReacted("c-1", "Dana");
    const cookie = cookieHeaderOf(await guestReacts("PUT", token, { commentId: "c-1" }));
    const shown = JSON.stringify(await guestView(token, cookie));
    const { rows: keys } = await db.query<{ key: string }>(
      `SELECT actor_key AS key FROM comment_reactions
       UNION SELECT actor_key FROM squint_share_reactions`,
    );
    const { rows: emails } = await db.query<{ email: string }>("SELECT email FROM users");
    const secrets = [
      ...keys.map((row) => row.key),
      ...emails.map((row) => row.email),
      world.owner.userId,
      world.ben.userId,
      cookie.split("=")[1] ?? "",
    ];
    expect(secrets.length).toBeGreaterThan(6);
    for (const secret of secrets) expect(shown).not.toContain(secret);
    expect(shown).not.toMatch(/"(key|at|email)":/);
  });
});
