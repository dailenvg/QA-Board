import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { REPLY, STATE } from "@/test/share-fixture";
import {
  addFolder,
  memberSeat,
  NOW,
  seat,
  TEST_AUTH_SECRET,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { migrate } from "../share/migrate";
import { inlineBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import { createShare } from "../share/service";
import type { Comment, Reply } from "../store/types";
import { personKey } from "./members/person-key";
import { createProject, trashProject } from "./projects";
import { attachShare, syncShareLink } from "./share-links";
import { toDate } from "./times";
import type { WorkspaceSnapshot } from "./types";

/**
 * Comment reactions in the workspace (067): members set and unset their own on any comment or
 * reply they see, reads show them by person key with names as they are now, and the cursor PATCH
 * copies the review link's guest reactions in from the link, against a watermark only the server
 * holds. On PGlite and, with TEST_DATABASE_URL, on Postgres.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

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

/** A guest's key on the link, as the reactor cookie's hash makes it: `g` and 22 characters. */
const guestKey = (n: number) => `g${String(n).padStart(22, "0")}`;

describe.each(databases)("comment reactions (%s)", (_name, make) => {
  let db: Database;
  let owner: Seat;
  let ben: Seat;
  let stranger: Seat;

  const base = (who: Seat = owner) => `/api/w/${who.workspaceId}/projects/p1/comments`;
  const commentPath = (comment: string, reaction = "love") =>
    `${base()}/${comment}/reactions/${reaction}`;
  const replyPath = (comment: string, reply: string, reaction = "love") =>
    `${base()}/${comment}/replies/${reply}/reactions/${reaction}`;

  const put = (path: string, who: Seat = owner) =>
    call("PUT", path, { cookie: who.cookie, body: {} });
  const remove = (path: string, who: Seat = owner) =>
    call("DELETE", path, { cookie: who.cookie, body: {} });

  async function snapshot(who: Seat = owner): Promise<WorkspaceSnapshot> {
    const answered = await call("GET", `/api/w/${who.workspaceId}/snapshot`, {
      cookie: who.cookie,
    });
    return (await answered.json()) as WorkspaceSnapshot;
  }

  async function commentOf(id: string, who: Seat = owner): Promise<Comment | undefined> {
    return (await snapshot(who)).comments.find((comment) => comment.id === id);
  }

  async function replyOf(id: string, who: Seat = owner): Promise<Reply | undefined> {
    return (await snapshot(who)).replies.find((reply) => reply.id === id);
  }

  async function count(table = "comment_reactions"): Promise<number> {
    const { rows } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table}`,
    );
    return rows[0]?.count ?? 0;
  }

  async function postComment(id: string, extra: Record<string, unknown> = {}) {
    const posted = await call("POST", base(), {
      cookie: owner.cookie,
      body: { id, x: 1, y: 1, body: "Bigger logo", author: "Ana", ...extra },
    });
    expect(posted.status).toBe(201);
  }

  async function postReply(comment: string, id: string, extra: Record<string, unknown> = {}) {
    const posted = await call("POST", `${base()}/${comment}/replies`, {
      cookie: owner.cookie,
      body: { id, body: "On it", author: "Ana", ...extra },
    });
    expect(posted.status).toBe(201);
  }

  /**
   * Workspace acme: owner Ana, member Ben, project p1 with comments c-1 (reply r-1) and c-2;
   * workspace bravo's owner is a stranger to it.
   */
  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    db = await make();
    holder.db = db;
    owner = await seat(db, "acme");
    stranger = await seat(db, "bravo");
    await db.query("UPDATE users SET name = 'Ana' WHERE id = $1", [owner.userId]);
    ben = await memberSeat(db, owner.workspaceId, undefined, "Ben Ito");
    await addFolder(db, owner.workspaceId);
    await createProject(db, owner.workspaceId, URL_PROJECT("p1"), NOW);
    await postComment("c-1");
    await postComment("c-2");
    await postReply("c-1", "r-1");
  });

  describe("a member's reactions", () => {
    it("keeps one row per member per reaction per target: PUT twice is one, DELETE twice is 204", async () => {
      expect((await put(commentPath("c-1"))).status).toBe(204);
      expect((await put(commentPath("c-1"))).status).toBe(204);
      expect((await put(replyPath("c-1", "r-1"))).status).toBe(204);
      expect((await put(replyPath("c-1", "r-1"))).status).toBe(204);
      expect(await count()).toBe(2);
      expect((await remove(commentPath("c-1"))).status).toBe(204);
      expect((await remove(commentPath("c-1"))).status).toBe(204);
      expect((await remove(replyPath("c-1", "r-1"))).status).toBe(204);
      expect((await remove(replyPath("c-1", "r-1"))).status).toBe(204);
      expect(await count()).toBe(0);
    });

    it("keeps each member's and each reaction's own row, and a DELETE takes only the caller's", async () => {
      await put(commentPath("c-1"));
      await put(commentPath("c-1"), ben);
      await put(commentPath("c-1", "hmm"));
      expect(await count()).toBe(3);
      await remove(commentPath("c-1"), ben);
      const { rows } = await db.query<{ actor_user_id: string; reaction: string }>(
        "SELECT actor_user_id, reaction FROM comment_reactions ORDER BY reaction",
      );
      expect(rows).toEqual([
        { actor_user_id: owner.userId, reaction: "hmm" },
        { actor_user_id: owner.userId, reaction: "love" },
      ]);
    });

    it("answers 404 for a reply under another comment, an unknown target, reaction or id", async () => {
      await postReply("c-2", "r-2");
      const missing = [
        replyPath("c-2", "r-1"),
        replyPath("c-1", "r-2"),
        replyPath("c-1", "nope"),
        commentPath("nope"),
        commentPath("c-1", "laugh"),
        commentPath("c-1", "Love"),
        commentPath("c%2F1"),
        `/api/w/${owner.workspaceId}/projects/p9/comments/c-1/reactions/love`,
      ];
      for (const path of missing) {
        expect((await put(path)).status, `PUT ${path}`).toBe(404);
        expect((await remove(path)).status, `DELETE ${path}`).toBe(404);
      }
      expect(await count()).toBe(0);
    });

    it("answers 404 on a trashed project, and keeps its rows for a restore", async () => {
      await put(commentPath("c-1"));
      await trashProject(db, owner.workspaceId, "p1", NOW);
      expect((await put(commentPath("c-2"))).status).toBe(404);
      expect((await put(replyPath("c-1", "r-1"))).status).toBe(404);
      expect((await remove(commentPath("c-1"))).status).toBe(404);
      expect(await count()).toBe(1);
    });

    it("works on an archived project, a team-only comment or reply, and a resolved comment", async () => {
      const archived = await call("PUT", `/api/w/${owner.workspaceId}/projects/p1/archive`, {
        cookie: owner.cookie,
        body: { archived: true },
      });
      expect(archived.status).toBe(200);
      await postComment("c-team", { teamOnly: true });
      await postReply("c-1", "r-team", { teamOnly: true });
      await db.query("UPDATE comments SET status = 'resolved' WHERE id = 'c-2'");
      for (const path of [
        commentPath("c-1"),
        commentPath("c-team"),
        replyPath("c-1", "r-team"),
        commentPath("c-2"),
      ]) {
        expect((await put(path, ben)).status, path).toBe(204);
      }
      expect(await count()).toBe(4);
    });

    it("goes with its comment or reply", async () => {
      await put(commentPath("c-1"));
      await put(replyPath("c-1", "r-1"));
      await put(commentPath("c-2"));
      const asOwner = { cookie: owner.cookie, body: {} };
      expect((await call("DELETE", `${base()}/c-1/replies/r-1`, asOwner)).status).toBe(204);
      expect(await count()).toBe(2);
      expect((await call("DELETE", `${base()}/c-1`, asOwner)).status).toBe(204);
      expect(await count()).toBe(1);
    });

    it("refuses a stranger (404) and another site (403), and writes nothing", async () => {
      expect((await put(commentPath("c-1"), stranger)).status).toBe(404);
      const crossSite = await call("PUT", commentPath("c-1"), {
        cookie: owner.cookie,
        body: {},
        headers: { origin: "https://evil.test" },
      });
      expect(crossSite.status).toBe(403);
      expect(await count()).toBe(0);
    });
  });

  describe("reading them", () => {
    it("shows each reaction's members oldest first, by key, with `team`, `at` and the viewer's `mine`", async () => {
      await put(commentPath("c-1"), ben);
      await put(commentPath("c-1"));
      await put(commentPath("c-1", "dislike"), ben);
      await put(replyPath("c-1", "r-1", "hmm"));
      await db.query("UPDATE comment_reactions SET created_at = $1 WHERE actor_user_id = $2", [
        toDate(NOW),
        ben.userId,
      ]);
      await db.query("UPDATE comment_reactions SET created_at = $1 WHERE actor_user_id = $2", [
        toDate(NOW + 1000),
        owner.userId,
      ]);
      const ws = owner.workspaceId;
      const anaActor = { name: "Ana", key: personKey(ws, owner.userId), team: true };
      const benActor = { name: "Ben Ito", key: personKey(ws, ben.userId), team: true };
      expect((await commentOf("c-1"))?.reactions).toEqual({
        love: {
          count: 2,
          actors: [
            { ...benActor, at: NOW },
            { ...anaActor, you: true, at: NOW + 1000 },
          ],
          mine: true,
        },
        dislike: { count: 1, actors: [{ ...benActor, at: NOW }], mine: false },
      });
      expect(Object.keys((await commentOf("c-1"))?.reactions ?? {})).toEqual(["love", "dislike"]);
      expect((await replyOf("r-1"))?.reactions).toEqual({
        hmm: { count: 1, actors: [{ ...anaActor, you: true, at: NOW + 1000 }], mine: true },
      });
      const asBen = await commentOf("c-1", ben);
      expect(asBen?.reactions?.love?.mine).toBe(true);
      expect(asBen?.reactions?.love?.actors.map((actor) => actor.you)).toEqual([true, undefined]);
      expect((await replyOf("r-1", ben))?.reactions?.hmm?.mine).toBe(false);
    });

    it("leaves `reactions` off what nobody reacted to, and never sends a user id", async () => {
      await put(commentPath("c-1"), ben);
      const read = await snapshot();
      expect(read.comments.find((comment) => comment.id === "c-2")).not.toHaveProperty("reactions");
      expect(read.replies.find((reply) => reply.id === "r-1")).not.toHaveProperty("reactions");
      const wire = JSON.stringify(read);
      for (const who of [owner, ben]) expect(wire).not.toContain(who.userId);
    });

    it("shows a rename at once, the stored name once the account has none, and a removed member's", async () => {
      await put(commentPath("c-1"), ben);
      await db.query("UPDATE users SET name = 'Benjamin Ito' WHERE id = $1", [ben.userId]);
      expect((await commentOf("c-1"))?.reactions?.love?.actors[0]?.name).toBe("Benjamin Ito");
      await db.query("UPDATE users SET name = NULL WHERE id = $1", [ben.userId]);
      expect((await commentOf("c-1"))?.reactions?.love?.actors[0]?.name).toBe("Ben Ito");
      await db.query("DELETE FROM memberships WHERE user_id = $1", [ben.userId]);
      const love = (await commentOf("c-1"))?.reactions?.love;
      expect(love?.count).toBe(1);
      expect(love?.actors[0]).toMatchObject({ name: "Ben Ito", team: true });
    });

    it("keeps 'Team member' for a member who never gave a name", async () => {
      await db.query("UPDATE users SET name = NULL WHERE id = $1", [owner.userId]);
      await put(commentPath("c-1"));
      const { rows } = await db.query<{ actor_name: string }>(
        "SELECT actor_name FROM comment_reactions",
      );
      expect(rows).toEqual([{ actor_name: "Team member" }]);
      expect((await commentOf("c-1"))?.reactions?.love?.actors[0]?.name).toBe("Team member");
    });
  });

  describe("the mirror, in the cursor PATCH", () => {
    let shareId: string;

    /** The link's guest comment `id`, made at `createdAt`, as a guest's post leaves it there. */
    async function linkGuestComment(id: string, createdAt = NOW) {
      await db.query(
        `INSERT INTO squint_share_comments (share_id, id, data, origin) VALUES ($1, $2, $3, 'client')`,
        [shareId, id, { id, x: 1, y: 1, body: "Hi", author: "Cleo", createdAt }],
      );
    }

    /** The link's guest reply `id` under `comment`, made at `createdAt`. */
    async function linkGuestReply(comment: string, id: string, createdAt = NOW) {
      await db.query(
        `INSERT INTO squint_share_replies (share_id, comment_id, id, data, origin)
         VALUES ($1, $2, $3, $4, 'client')`,
        [shareId, comment, id, { id, commentId: comment, body: "Hi", author: "Cleo", createdAt }],
      );
    }

    /** The workspace's copy of a guest's comment, as saving it from the link makes it. */
    async function savedGuestComment(id: string, createdAt = NOW) {
      await db.query(
        `INSERT INTO comments (project_id, id, x, y, body, author_name, origin, created_at)
         VALUES ('p1', $1, 1, 1, 'Hi', 'Cleo', 'client', $2)`,
        [id, toDate(createdAt)],
      );
    }

    /** The workspace's copy of a guest's reply under `comment`. */
    async function savedGuestReply(comment: string, id: string, createdAt = NOW) {
      await db.query(
        `INSERT INTO comment_replies (project_id, comment_id, id, body, author_name, origin,
           created_at)
         VALUES ('p1', $1, $2, 'Hi', 'Cleo', 'client', $3)`,
        [comment, id, toDate(createdAt)],
      );
    }

    interface Seeded {
      comment?: string;
      reply?: string | null;
      reaction?: string;
      actor?: number;
      name?: string;
      reactedAt?: number;
    }

    /** A guest's live reaction on the link, as the guest's writer puts it: its seq. */
    async function guestReacts({
      comment = "c-1",
      reply = null,
      reaction = "love",
      actor = 1,
      name = "Cleo",
      reactedAt = NOW,
    }: Seeded = {}): Promise<number> {
      const { rows } = await db.query<{ seq: string }>(
        `INSERT INTO squint_share_reactions
           (share_id, comment_id, reply_id, reaction, actor_key, actor_name, reacted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (share_id, comment_id, (COALESCE(reply_id, '')), reaction, actor_key)
         DO UPDATE SET removed = false, seq = nextval('squint_share_seq'),
           reacted_at = EXCLUDED.reacted_at, actor_name = EXCLUDED.actor_name
         RETURNING seq`,
        [shareId, comment, reply, reaction, guestKey(actor), name, toDate(reactedAt)],
      );
      return Number(rows[0]?.seq);
    }

    /** A guest's un-react: the row stays as a tombstone with a new seq. */
    async function guestUnreacts({
      comment = "c-1",
      reply = null,
      reaction = "love",
      actor = 1,
    }: Seeded = {}): Promise<number> {
      const { rows } = await db.query<{ seq: string }>(
        `UPDATE squint_share_reactions SET removed = true, seq = nextval('squint_share_seq')
         WHERE share_id = $1 AND comment_id = $2 AND COALESCE(reply_id, '') = COALESCE($3, '')
           AND reaction = $4 AND actor_key = $5
         RETURNING seq`,
        [shareId, comment, reply, reaction, guestKey(actor)],
      );
      return Number(rows[0]?.seq);
    }

    const sync = (body: Record<string, unknown> = {}, cursor = 0) =>
      call("PATCH", `/api/w/${owner.workspaceId}/projects/p1/share-link`, {
        cookie: ben.cookie,
        body: { cursor, lastSyncedAt: NOW, ...body },
      });

    async function through(): Promise<number | null> {
      const { rows } = await db.query<{ through: string }>(
        "SELECT through FROM squint_share_reaction_mirror WHERE share_id = $1",
        [shareId],
      );
      return rows[0] ? Number(rows[0].through) : null;
    }

    interface Mirrored {
      comment_id: string;
      reply_id: string | null;
      reaction: string;
      actor_key: string;
      actor_name: string;
    }

    async function mirrored(): Promise<Mirrored[]> {
      const { rows } = await db.query<Mirrored>(
        `SELECT comment_id, reply_id, reaction, actor_key, actor_name FROM comment_reactions
         WHERE origin = 'client' ORDER BY comment_id, reply_id NULLS FIRST, reaction, actor_key`,
      );
      return rows;
    }

    /** p1's review link holds c-1 and its reply r-1, pushed by the owner. */
    beforeEach(async () => {
      const store = createPostgresStore(db);
      const created = await createShare(
        { store, blobs: inlineBackend },
        { ...STATE, replies: [REPLY] },
        NOW,
      );
      shareId = created.shareId;
      const { token, ownerKey } = created;
      await db.transaction((tx) =>
        attachShare(
          tx,
          owner.workspaceId,
          "p1",
          { shareId, token, ownerKey },
          NOW,
          TEST_AUTH_SECRET,
        ),
      );
    });

    it("copies the link's live reactions as clients', from the link, by guest key", async () => {
      await guestReacts();
      await guestReacts({ reaction: "wow", actor: 2, name: "Guest 1" });
      const last = await guestReacts({ reply: "r-1", reaction: "hmm" });
      expect((await sync()).status).toBe(204);
      expect(await mirrored()).toEqual([
        {
          comment_id: "c-1",
          reply_id: null,
          reaction: "love",
          actor_key: guestKey(1),
          actor_name: "Cleo",
        },
        {
          comment_id: "c-1",
          reply_id: null,
          reaction: "wow",
          actor_key: guestKey(2),
          actor_name: "Guest 1",
        },
        {
          comment_id: "c-1",
          reply_id: "r-1",
          reaction: "hmm",
          actor_key: guestKey(1),
          actor_name: "Cleo",
        },
      ]);
      const { rows } = await db.query<{ source_share_id: string; actor_user_id: null }>(
        "SELECT DISTINCT source_share_id, actor_user_id FROM comment_reactions",
      );
      expect(rows).toEqual([{ source_share_id: shareId, actor_user_id: null }]);
      expect(await through()).toBe(last);
      const comment = await commentOf("c-1");
      expect(comment?.reactions?.love).toEqual({
        count: 1,
        actors: [{ name: "Cleo", key: guestKey(1), at: NOW }],
        mine: false,
      });
      expect(comment?.reactions?.wow?.actors[0]).not.toHaveProperty("team");
    });

    it("deletes the copy of what a guest took back, and ends at the last seq", async () => {
      await guestReacts();
      await guestReacts({ actor: 2 });
      await sync();
      expect(await mirrored()).toHaveLength(2);
      const last = await guestUnreacts();
      await sync();
      expect((await mirrored()).map((row) => row.actor_key)).toEqual([guestKey(2)]);
      expect(await through()).toBe(last);
    });

    it("reads nothing from the request: the body's extras and the cursor change nothing", async () => {
      const seq = await guestReacts();
      // A later guest comment, pulled in the same batch, moved the browser's cursor past it.
      await linkGuestComment("k-1");
      const forged = {
        reactions: [{ commentId: "c-2", reaction: "love", actorKey: guestKey(9), name: "Forged" }],
        since: seq + 100,
        through: seq + 100,
      };
      expect((await sync(forged, seq + 50)).status).toBe(204);
      expect(await mirrored()).toEqual([
        {
          comment_id: "c-1",
          reply_id: null,
          reaction: "love",
          actor_key: guestKey(1),
          actor_name: "Cleo",
        },
      ]);
      expect(await through()).toBe(seq);
    });

    it("still copies a reaction after a PATCH that never mirrored and one whose mirror threw", async () => {
      const seq = await guestReacts();
      // An old bundle's PATCH, from before the mirror: the cursor moves past the reaction.
      expect(
        await syncShareLink(db, owner.workspaceId, "p1", { cursor: seq, lastSyncedAt: NOW }),
      ).toBe(true);
      expect(await mirrored()).toEqual([]);
      // A PATCH whose mirror fails: still 204, the watermark where it was, the failure logged.
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      holder.db = failingMirror(db);
      expect((await sync({}, seq)).status).toBe(204);
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/^squint reactions: mirror failed/));
      expect(await through()).toBeNull();
      expect(await mirrored()).toEqual([]);
      // The next PATCH copies it.
      holder.db = db;
      expect((await sync({}, seq)).status).toBe(204);
      expect(await mirrored()).toHaveLength(1);
      expect(await through()).toBe(seq);
    });

    it("holds below a reaction on a guest comment not saved yet, applies the rest, then copies it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await linkGuestComment("k-1");
      const held = await guestReacts({ comment: "k-1" });
      const later = await guestReacts({ actor: 2 });
      await sync();
      expect((await mirrored()).map((row) => row.comment_id)).toEqual(["c-1"]);
      expect(await through()).toBe(held - 1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`held below seq ${held}`));
      await savedGuestComment("k-1");
      await sync();
      expect((await mirrored()).map((row) => row.comment_id)).toEqual(["c-1", "k-1"]);
      expect(await through()).toBe(later);
    });

    it("passes a held reaction once the guest takes it back, or its comment leaves the link", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await linkGuestComment("k-1");
      await linkGuestComment("k-2");
      const first = await guestReacts({ comment: "k-1" });
      const held = await guestReacts({ comment: "k-2" });
      await sync();
      expect(await through()).toBe(first - 1);
      const tombstone = await guestUnreacts({ comment: "k-1" });
      await sync();
      expect(await through(), "k-2 still holds").toBe(held - 1);
      expect(tombstone).toBeGreaterThan(held);
      await db.query("DELETE FROM squint_share_comments WHERE share_id = $1 AND id = 'k-2'", [
        shareId,
      ]);
      const after = await guestReacts({ actor: 3 });
      await sync();
      expect(await through()).toBe(after);
      expect(await mirrored()).toEqual([
        {
          comment_id: "c-1",
          reply_id: null,
          reaction: "love",
          actor_key: guestKey(3),
          actor_name: "Cleo",
        },
      ]);
    });

    it("skips and logs a target the workspace has under that id but that isn't it, and never holds on it", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      // The workspace's k-1 was made a moment later than the link's: not the same comment.
      await linkGuestComment("k-1", NOW);
      await savedGuestComment("k-1", NOW + 1);
      const mismatch = await guestReacts({ comment: "k-1" });
      const later = 1001;
      await db.query(
        `INSERT INTO squint_share_reactions (share_id, comment_id, reaction, actor_key, actor_name)
         SELECT $1, 'c-1', 'love', 'g' || lpad(n::text, 22, '0'), 'Guest ' || n
         FROM generate_series(1, $2::int) AS n`,
        [shareId, later],
      );
      const { rows } = await db.query<{ seq: string }>(
        "SELECT max(seq) AS seq FROM squint_share_reactions WHERE share_id = $1",
        [shareId],
      );
      await sync();
      expect(await count()).toBe(later);
      expect(await through()).toBe(Number(rows[0]?.seq));
      expect(await through()).toBeGreaterThan(mismatch);
      const mismatches = error.mock.calls.filter(([line]) =>
        String(line).startsWith("squint reactions: target mismatch"),
      );
      expect(mismatches).toEqual([
        [`squint reactions: target mismatch (share ${shareId}, comment k-1)`],
      ]);
      await sync();
      expect(error).toHaveBeenCalledTimes(1);
    });

    it("moves a re-react's time forward, and follows a rename", async () => {
      await guestReacts({ reactedAt: NOW });
      await sync();
      await guestUnreacts();
      await guestReacts({ reactedAt: NOW + 60_000, name: "Cleo Park" });
      await sync();
      const { rows } = await db.query<{ created_at: Date; actor_name: string }>(
        "SELECT created_at, actor_name FROM comment_reactions",
      );
      expect(rows).toEqual([{ created_at: toDate(NOW + 60_000), actor_name: "Cleo Park" }]);
      expect((await commentOf("c-1"))?.reactions?.love?.actors[0]?.at).toBe(NOW + 60_000);
    });

    describe("matching link targets to the workspace's (LINK_TARGET)", () => {
      beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => {});
      });

      it("copies onto a saved guest comment and reply made at the same moment", async () => {
        await linkGuestComment("k-1", NOW + 5);
        await linkGuestReply("k-1", "kr-1", NOW + 6);
        await savedGuestComment("k-1", NOW + 5);
        await savedGuestReply("k-1", "kr-1", NOW + 6);
        await guestReacts({ comment: "k-1" });
        await guestReacts({ comment: "k-1", reply: "kr-1" });
        await sync();
        expect((await mirrored()).map((row) => [row.comment_id, row.reply_id])).toEqual([
          ["k-1", null],
          ["k-1", "kr-1"],
        ]);
      });

      it("copies onto a guest comment an owner row carries, as a replacement link does", async () => {
        await savedGuestComment("k-old", NOW - 1000);
        await db.query(
          `INSERT INTO squint_share_comments (share_id, id, data, origin)
           VALUES ($1, 'k-old', '{"createdAt": 1}', 'owner')`,
          [shareId],
        );
        await guestReacts({ comment: "k-old" });
        await sync();
        expect((await mirrored()).map((row) => row.comment_id)).toEqual(["k-old"]);
      });

      it("copies nothing onto a team-only, a team or another guest comment that shares a guest comment's id", async () => {
        await postComment("k-team", { teamOnly: true });
        await postComment("k-ours");
        await savedGuestComment("k-theirs", NOW + 1);
        for (const id of ["k-team", "k-ours", "k-theirs"]) {
          await linkGuestComment(id, NOW);
          await guestReacts({ comment: id });
        }
        const last = await guestReacts({ actor: 2 });
        await sync();
        expect((await mirrored()).map((row) => row.comment_id)).toEqual(["c-1"]);
        expect(await through()).toBe(last);
      });

      it("copies nothing onto a reply with the id under another comment, or kept to the team", async () => {
        await linkGuestReply("c-1", "kr-1", NOW);
        await savedGuestReply("c-2", "kr-1", NOW);
        await guestReacts({ reply: "kr-1" });
        await postReply("c-1", "r-team", { teamOnly: true });
        await linkGuestReply("c-1", "r-team", NOW);
        await guestReacts({ reply: "r-team" });
        await sync();
        expect(await mirrored()).toEqual([]);
      });

      it("copies nothing onto a reply whose comment is kept to the team", async () => {
        await db.query("UPDATE comments SET team_only = true WHERE id = 'c-1'");
        await guestReacts({ reply: "r-1" });
        await sync();
        expect(await mirrored()).toEqual([]);
      });

      it("copies nothing onto a team-only comment an owner row still carries, and passes it", async () => {
        await db.query("UPDATE comments SET team_only = true WHERE id = 'c-2'");
        await db.query(
          `INSERT INTO squint_share_comments (share_id, id, data, origin)
           VALUES ($1, 'c-2', '{"createdAt": 1}', 'owner')`,
          [shareId],
        );
        const seq = await guestReacts({ comment: "c-2" });
        await sync();
        expect(await mirrored()).toEqual([]);
        expect(await through()).toBe(seq);
      });

      it("copies nothing onto a team-only reply an owner row still carries", async () => {
        await db.query("UPDATE comment_replies SET team_only = true WHERE id = 'r-1'");
        await guestReacts({ reply: "r-1" });
        await sync();
        expect(await mirrored()).toEqual([]);
      });

      it("copies nothing onto a guest reply whose guest comment isn't the workspace's", async () => {
        await linkGuestComment("k-1", NOW);
        await linkGuestReply("k-1", "kr-1", NOW + 6);
        await savedGuestComment("k-1", NOW + 5);
        await savedGuestReply("k-1", "kr-1", NOW + 6);
        await guestReacts({ comment: "k-1", reply: "kr-1" });
        await sync();
        expect(await mirrored()).toEqual([]);
      });
    });
  });
});

/** `db` whose mirror transaction fails at its first statement, as a dropped connection would. */
function failingMirror(db: Database): Database {
  const failing = (tx: Queryable): Queryable => ({
    query<Row>(text: string, params?: unknown[]) {
      return text.includes("pg_advisory_xact_lock")
        ? Promise.reject(Object.assign(new Error("connection lost"), { code: "57P01" }))
        : tx.query<Row>(text, params);
    },
  });
  return {
    query<Row>(text: string, params?: unknown[]) {
      return db.query<Row>(text, params);
    },
    transaction: (run) => db.transaction((tx) => run(failing(tx))),
  };
}
