import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import {
  addEntries,
  addProject,
  createLink,
  entryTokenOf,
  folderWorld,
  linkProject,
} from "@/test/folder-link-fixture";
import {
  answerOf,
  cookieHeaderOf,
  guestReacts,
  guestView,
  linkFor,
  reactionsIn,
  reactionWorld,
  setCookieOf,
  type ReactionWorld,
} from "@/test/guest-reactions-fixture";
import { adaptPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import { COMMENT, REPLY, REPLY_CAPS } from "@/test/share-fixture";
import { NOW, TEST_AUTH_SECRET, URL_PROJECT } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { DEADLOCK_DETECTED } from "../db/deadlock";
import { REVIEWER_NAME_MAX_AGE } from "../share-client/reviewer-name";
import { createProject } from "../workspace/projects";
import { openGuestShare } from "./guest-share";
import { SHARE_LIMITS } from "./limits";
import { migrate } from "./migrate";
import { createPostgresStore } from "./postgres-store";
import { reactorCookieName, reactorKey } from "./reactor-cookie";
import { pullChanges } from "./service";

/**
 * A guest's comment reactions through their routes (PR 4a), on a workspace's review link in
 * PGlite and, with TEST_DATABASE_URL, in Postgres: the reactor cookie, "Guest N", the closure
 * matrix, the rate limit, the pull, and that a reaction never queues an email.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null, notify: true }));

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
        store: createPostgresStore(holder.db as Database, false, { notify: () => holder.notify }),
        blobs: inlineBackend,
      }),
  };
});

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.useRealTimers();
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

const C1 = { commentId: "c-1" };
const R1 = { commentId: "c-1", replyId: "r-1" };
const HOUR = 3_600_000;

describe.each(databases)("guest reaction routes (%s)", (_name, make) => {
  let world: ReactionWorld;
  let db: Database;
  let token: string;
  let shareId: string;

  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
    db = await make();
    holder.db = db;
    holder.notify = true;
    world = await reactionWorld(db);
    ({ token, shareId } = world.link);
  });

  interface LinkRow {
    actor_key: string;
    actor_name: string;
    guest_number: number | null;
    removed: boolean;
    seq: string;
    reacted_at: Date;
  }

  /** The link's rows for `reaction` on the target, by guest. */
  async function rows(reaction = "love", replyId: string | null = null): Promise<LinkRow[]> {
    const { rows: found } = await db.query<LinkRow>(
      `SELECT actor_key, actor_name, guest_number, removed, seq, reacted_at
       FROM squint_share_reactions
       WHERE share_id = $1 AND comment_id = 'c-1' AND reply_id IS NOT DISTINCT FROM $2
         AND reaction = $3
       ORDER BY seq`,
      [shareId, replyId, reaction],
    );
    return found;
  }

  describe("the reactor cookie", () => {
    it("is issued by the first PUT, HttpOnly for the whole site for 90 days, and answers the reactions", async () => {
      const first = await guestReacts("PUT", token, C1);
      expect(await answerOf(first.clone())).toEqual({
        status: 200,
        reactions: { love: { count: 1, actors: [{ name: "Guest 1", you: true }], mine: true } },
      });
      expect(first.headers.get("cache-control")).toBe("no-store");
      const cookie = setCookieOf(first);
      expect(cookie?.name).toBe(reactorCookieName(shareId, TEST_AUTH_SECRET));
      expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(cookie?.attributes).toEqual(
        expect.arrayContaining([
          "httponly",
          "samesite=lax",
          "path=/",
          `max-age=${REVIEWER_NAME_MAX_AGE}`,
        ]),
      );
      // Only its hash is kept, as the guest's key.
      const [row] = await rows();
      expect(row?.actor_key).toBe(reactorKey(cookie?.value ?? ""));
      const { rows: leaked } = await db.query(
        "SELECT 1 FROM squint_share_reactions WHERE actor_key = $1 OR actor_name = $1",
        [cookie?.value],
      );
      expect(leaked).toEqual([]);
    });

    it("is sent again with a fresh Max-Age on every PUT, keeping the same guest", async () => {
      const first = await guestReacts("PUT", token, C1);
      const cookie = cookieHeaderOf(first);
      for (const reaction of ["hmm", "hmm", "wow"]) {
        const again = await guestReacts("PUT", token, { ...C1, reaction }, { cookie });
        expect(again.status).toBe(200);
        expect(cookieHeaderOf(again)).toBe(cookie);
        expect(setCookieOf(again)?.attributes).toContain(`max-age=${REVIEWER_NAME_MAX_AGE}`);
      }
      const view = await guestView(token, cookie);
      expect(Object.keys(reactionsIn(view, "c-1") ?? {})).toEqual(["love", "hmm", "wow"]);
      expect(reactionsIn(view, "c-1")?.wow?.actors).toEqual([{ name: "Guest 1", you: true }]);
    });

    it("is never set by a DELETE or a refused PUT", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      expect(setCookieOf(await guestReacts("DELETE", token, C1, { cookie }))).toBeNull();
      expect(setCookieOf(await guestReacts("PUT", token, { commentId: "c-unknown" }))).toBeNull();
    });

    it.each([
      ["42 characters", "A".repeat(42)],
      ["44 characters", "A".repeat(44)],
      ["a character outside base64url", `${"A".repeat(42)}.`],
    ])("ignores a value of %s: a PUT makes a new guest, a DELETE does nothing", async (_c, bad) => {
      const first = await guestReacts("PUT", token, C1);
      const name = setCookieOf(first)?.name ?? "";
      const cookie = `${name}=${bad}`;
      const removed = await guestReacts("DELETE", token, C1, { cookie });
      expect(removed.status).toBe(204);
      const again = await guestReacts("PUT", token, C1, { cookie });
      expect(setCookieOf(again)?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(setCookieOf(again)?.value).not.toBe(bad);
      expect((await rows()).map((row) => [row.actor_name, row.removed])).toEqual([
        ["Guest 1", false],
        ["Guest 2", false],
      ]);
    });

    it("answers a DELETE without one with 204, taking nothing back", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      const anonymous = await guestReacts("DELETE", token, C1);
      expect(anonymous.status).toBe(204);
      expect(await anonymous.text()).toBe("");
      expect((await rows()).map((row) => row.removed)).toEqual([false]);
      const own = await guestReacts("DELETE", token, C1, { cookie });
      expect(await answerOf(own)).toEqual({ status: 200, reactions: {} });
      expect((await rows()).map((row) => row.removed)).toEqual([true]);
    });

    it("is one per link: another link's cookie makes a new guest there", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      await createProject(db, world.owner.workspaceId, URL_PROJECT("p2"), NOW);
      const other = await linkFor(db, world.owner, "p2");
      const there = await guestReacts("PUT", other.token, C1, { cookie });
      const name = setCookieOf(there)?.name;
      expect(name).toBe(reactorCookieName(other.shareId, TEST_AUTH_SECRET));
      expect(name).not.toBe(reactorCookieName(shareId, TEST_AUTH_SECRET));
      expect(await answerOf(there)).toMatchObject({
        reactions: { love: { actors: [{ name: "Guest 1", you: true }] } },
      });
      // Back on the first link, the first cookie is still that guest.
      expect(reactionsIn(await guestView(token, cookie), "c-1")?.love?.mine).toBe(true);
      expect(reactionsIn(await guestView(other.token, cookie), "c-1")?.love?.mine).toBe(false);
    });

    it("marks the guest's own in the page the server renders too", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      const opened = await openGuestShare(token, `squint_reviewer_name=Cleo; ${cookie}`);
      const shown = opened && !opened.locked ? reactionsIn(opened.view, "c-1") : undefined;
      expect(shown?.love?.mine).toBe(true);
      const anonymous = await openGuestShare(token, null);
      expect(anonymous && !anonymous.locked && reactionsIn(anonymous.view, "c-1")?.love).toEqual({
        count: 1,
        actors: [{ name: "Guest 1" }],
        mine: false,
      });
    });
  });

  describe("names", () => {
    it("numbers unnamed guests by the link's counter, each keeping theirs", async () => {
      const ana = cookieHeaderOf(await guestReacts("PUT", token, C1));
      const ben = cookieHeaderOf(await guestReacts("PUT", token, C1));
      await guestReacts("PUT", token, { ...R1, reaction: "wow" }, { cookie: ana });
      expect((await rows()).map((row) => [row.actor_name, row.guest_number])).toEqual([
        ["Guest 1", 1],
        ["Guest 2", 2],
      ]);
      expect((await rows("wow", "r-1")).map((row) => row.actor_name)).toEqual(["Guest 1"]);
      expect(ben).not.toBe(ana);
    });

    it("never gives a number twice, even once a cascade took every row of the highest", async () => {
      await guestReacts("PUT", token, C1);
      await guestReacts("PUT", token, { commentId: "c-2" });
      // The owner's push deletes c-2, and Guest 2's only row with it.
      await world.store.deleteComments(shareId, ["c-2"]);
      const third = await guestReacts("PUT", token, C1);
      expect(await answerOf(third)).toMatchObject({
        reactions: { love: { actors: [{ name: "Guest 1" }, { name: "Guest 3", you: true }] } },
      });
    });

    it("keeps a guest's number once they give a name, on new rows too, and a name never wipes it", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      await guestReacts("PUT", token, C1, { cookie, body: { name: "  Cleo   Ray " } });
      await guestReacts(
        "PUT",
        token,
        { ...C1, reaction: "hmm" },
        { cookie, body: { name: "Cleo Ray" } },
      );
      expect((await rows()).map((row) => [row.actor_name, row.guest_number])).toEqual([
        ["Cleo Ray", 1],
      ]);
      expect((await rows("hmm")).map((row) => [row.actor_name, row.guest_number])).toEqual([
        ["Cleo Ray", 1],
      ]);
      // A named guest who never went unnamed has no number.
      await guestReacts("PUT", token, C1, { body: { name: "Dana" } });
      expect((await rows()).map((row) => row.guest_number)).toEqual([1, null]);
    });

    it.each([
      ["no name", {}],
      ["a blank one", { name: "   " }],
      ["one of only spaces and tabs", { name: " \t " }],
    ])("treats %s as unnamed: Guest N", async (_case, body) => {
      const response = await guestReacts("PUT", token, C1, { body });
      expect(await answerOf(response)).toMatchObject({
        reactions: { love: { actors: [{ name: "Guest 1", you: true }] } },
      });
    });

    it("refuses a name longer than a reviewer's, and a body that isn't one (400)", async () => {
      expect((await guestReacts("PUT", token, C1, { body: { name: "a".repeat(81) } })).status).toBe(
        400,
      );
      expect((await guestReacts("PUT", token, C1, { body: { name: 5 } })).status).toBe(400);
      expect(await rows()).toEqual([]);
    });

    it("measures a name once trimmed: a full-length one with spaces around it is taken", async () => {
      const name = "a".repeat(SHARE_LIMITS.author);
      const response = await guestReacts("PUT", token, C1, { body: { name: `  ${name} \t` } });
      expect(response.status).toBe(200);
      expect((await rows()).map((row) => row.actor_name)).toEqual([name]);
    });

    it("renames a guest's other live reactions with a new seq, never a new time", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      const [before] = await rows();
      await guestReacts(
        "PUT",
        token,
        { ...C1, reaction: "wow" },
        { cookie, body: { name: "Cleo" } },
      );
      const [after] = await rows();
      expect(after?.actor_name).toBe("Cleo");
      expect(Number(after?.seq)).toBeGreaterThan(Number(before?.seq));
      expect(after?.reacted_at).toEqual(before?.reacted_at);
    });
  });

  describe("when a guest may react", () => {
    it("takes a reaction on a comment and a reply while the link is open", async () => {
      expect((await guestReacts("PUT", token, C1)).status).toBe(200);
      expect((await guestReacts("PUT", token, R1)).status).toBe(200);
    });

    it.each([
      ["paused", "comments-paused"],
      ["signed off", "signed-off"],
      ["closed", "review-closed"],
    ])("refuses PUT and DELETE while the link is %s (403)", async (state, error) => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      if (state === "paused") {
        await db.query("UPDATE squint_shares SET comments_paused_at = $2 WHERE id = $1", [
          shareId,
          Date.now(),
        ]);
      } else if (state === "signed off") {
        const input = { id: "00000000-0000-4000-8000-000000000001", name: "Ana", note: null };
        expect((await world.store.signOff(shareId, input, Date.now())).kind).toBe("added");
      } else {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 73 * HOUR);
      }
      for (const method of ["PUT", "DELETE"] as const) {
        expect(await answerOf(await guestReacts(method, token, R1, { cookie }))).toEqual({
          status: 403,
          error,
        });
        expect(await answerOf(await guestReacts(method, token, C1, { cookie }))).toEqual({
          status: 403,
          error,
        });
      }
      expect((await rows()).map((row) => row.removed)).toEqual([false]);
    });

    it("refuses a resolved comment and its replies with 409 locked, on and off", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      await world.store.upsertComment(shareId, { ...COMMENT, status: "resolved" }, "owner");
      for (const [method, target] of [
        ["PUT", C1],
        ["PUT", R1],
        ["DELETE", C1],
      ] as const) {
        expect(await answerOf(await guestReacts(method, token, target, { cookie }))).toEqual({
          status: 409,
          error: "locked",
        });
      }
      expect((await rows()).map((row) => row.removed)).toEqual([false]);
    });

    it("answers 404 for a comment unknown or still being posted, a reply elsewhere, and bad paths", async () => {
      await world.store.insertComment(shareId, { ...COMMENT, id: "c-pending" }, "client", {
        claim: "n-1",
        cropKey: "crop:c-pending:n-1",
      });
      const targets = [
        { commentId: "c-unknown" },
        { commentId: "c-pending" },
        { commentId: "c-2", replyId: "r-1" },
        { commentId: "c-1", replyId: "r-unknown" },
        { commentId: "c-1", reaction: "watching" },
        { commentId: "c-1", reaction: "LOVE" },
        { commentId: "not an id" },
        { commentId: "c-1", replyId: "not an id" },
      ];
      for (const target of targets) {
        expect(await answerOf(await guestReacts("PUT", token, target))).toEqual({
          status: 404,
          error: "not-found",
        });
      }
      expect((await guestReacts("PUT", "x".repeat(43), C1)).status).toBe(404);
      const { rows: none } = await db.query("SELECT 1 FROM squint_share_reactions");
      expect(none).toEqual([]);
    });

    it("refuses a new reaction once the link holds 10,000, taken-back ones counted (413)", async () => {
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1));
      await guestReacts("DELETE", token, C1, { cookie });
      await db.query(
        `INSERT INTO squint_share_reactions (share_id, comment_id, reaction, actor_key, actor_name)
         SELECT $1, 'c-2', 'love', 'g' || lpad(n::text, 22, '0'), 'Guest ' || n
         FROM generate_series(1, $2::int) AS n`,
        [shareId, SHARE_LIMITS.reactions - 1],
      );
      expect(await answerOf(await guestReacts("PUT", token, C1))).toEqual({
        status: 413,
        error: "share-full",
      });
      // The guest's own taken-back reaction comes back, as it takes no new row.
      expect((await guestReacts("PUT", token, C1, { cookie })).status).toBe(200);
    });

    it("refuses another site before anything else (403)", async () => {
      const response = await guestReacts("PUT", token, C1, { origin: "https://evil.example" });
      expect(await answerOf(response)).toEqual({ status: 403, error: "cross-site" });
      expect(setCookieOf(response)).toBeNull();
      expect(await rows()).toEqual([]);
    });

    it("brakes past 120 reactions a minute from one address (429)", async () => {
      const from = "192.0.2.120";
      const cookie = cookieHeaderOf(await guestReacts("PUT", token, C1, { from }));
      const statuses: number[] = [];
      for (let index = 1; index <= 120; index += 1) {
        const method = index % 2 ? "DELETE" : "PUT";
        statuses.push((await guestReacts(method, token, C1, { cookie, from })).status);
      }
      expect(statuses.slice(0, 119).every((status) => status === 200)).toBe(true);
      expect(statuses[119]).toBe(429);
    }, 60_000);

    it("works through a project's token on a folder link, with the project's own cookie", async () => {
      const folder = await folderWorld(db, "folders");
      await addProject(folder, "fp1");
      const linked = await linkProject(folder, "fp1");
      await folder.services.store.upsertComment(linked.shareId, COMMENT, "owner");
      const link = await createLink(folder);
      await addEntries(folder, [{ projectId: "fp1", shareId: linked.shareId }]);
      const entryToken = entryTokenOf(link, linked.shareId);
      const reacted = await guestReacts("PUT", entryToken, C1);
      expect(reacted.status).toBe(200);
      expect(setCookieOf(reacted)?.name).toBe(reactorCookieName(linked.shareId, TEST_AUTH_SECRET));
      const cookie = cookieHeaderOf(reacted);
      expect(reactionsIn(await guestView(entryToken, cookie), "c-1")?.love?.mine).toBe(true);
      expect(reactionsIn(await guestView(linked.token, cookie), "c-1")?.love?.mine).toBe(true);
    });
  });

  describe("when Postgres aborts the write to break a deadlock", () => {
    /** `db`, whose next `times` transactions taking a link's reactions lock end in a deadlock. */
    function deadlocking(times: number): Database {
      let left = times;
      const deadlocks = (text: string, params?: unknown[]) =>
        text.includes("pg_advisory_xact_lock") &&
        String(params?.[0]).startsWith("squint:reactions:");
      return {
        query: (text, params) => db.query(text, params),
        transaction: (run) =>
          db.transaction((tx) =>
            run({
              async query(text, params) {
                if (left > 0 && deadlocks(text, params)) {
                  left -= 1;
                  throw Object.assign(new Error("deadlock detected"), { code: DEADLOCK_DETECTED });
                }
                return tx.query(text, params);
              },
            }),
          ),
      };
    }

    it("runs the whole transaction once more, which takes the reaction", async () => {
      holder.db = deadlocking(1);
      const response = await guestReacts("PUT", token, C1);
      expect(response.status).toBe(200);
      expect(await answerOf(response)).toMatchObject({
        reactions: { love: { actors: [{ name: "Guest 1", you: true }] } },
      });
      expect((await rows()).map((row) => row.guest_number)).toEqual([1]);
    });

    it("answers a second deadlock with 500 storage, having written nothing", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      holder.db = deadlocking(2);
      const response = await guestReacts("PUT", token, C1);
      logged.mockRestore();
      expect(await answerOf(response)).toEqual({ status: 500, error: "storage" });
      expect(await rows()).toEqual([]);
    });
  });

  describe("after a reaction", () => {
    it("queues no client activity email, while a guest's reply does", async () => {
      await guestReacts("PUT", token, C1);
      await guestReacts("PUT", token, R1);
      const queued = async () => {
        const { rows: found } = await db.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM guest_notifications",
        );
        return found[0]?.count;
      };
      expect(await queued()).toBe(0);
      // The routes' store, which queues emails for guests' comments and replies.
      const notifying = createPostgresStore(db, false, { notify: () => holder.notify });
      const reply = { ...REPLY, id: "k-1", author: "Cleo" };
      expect(await notifying.addClientReply(shareId, reply, REPLY_CAPS)).toBe("added");
      expect(await queued()).toBe(1);
    });

    it("comes in the owner's pull, taken back ones too, and the cursor passes them", async () => {
      const share = await world.store.byId(shareId);
      if (!share) throw new Error("no share");
      const reacted = await guestReacts("PUT", token, C1);
      const cookie = cookieHeaderOf(reacted);
      const first = await pullChanges(world.store, share, 0);
      expect(first.reactions).toEqual([
        {
          commentId: "c-1",
          replyId: null,
          reaction: "love",
          key: reactorKey(setCookieOf(reacted)?.value ?? ""),
          name: "Guest 1",
          removed: false,
          at: expect.any(Number) as number,
        },
      ]);
      const [row] = await rows();
      expect(first.cursor).toBe(Number(row?.seq));
      await guestReacts("DELETE", token, C1, { cookie });
      await guestReacts("PUT", token, R1, { cookie });
      const next = await pullChanges(world.store, share, first.cursor);
      expect(next.reactions?.map((entry) => [entry.replyId, entry.removed])).toEqual([
        [null, true],
        ["r-1", false],
      ]);
      const { rows: last } = await db.query<{ seq: string }>(
        "SELECT max(seq) AS seq FROM squint_share_reactions WHERE share_id = $1",
        [shareId],
      );
      expect(next.cursor).toBe(Number(last[0]?.seq));
      expect((await pullChanges(world.store, share, next.cursor)).reactions).toEqual([]);
    });
  });
});

describe("the guest reaction routes' source", () => {
  const ROUTES = [
    "app/api/s/[token]/comments/[commentId]/reactions/[reaction]/route.ts",
    "app/api/s/[token]/comments/[commentId]/replies/[replyId]/reactions/[reaction]/route.ts",
  ];
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

  it.each(ROUTES)(
    "%s goes through asClient alone, under clientReact, and never notifies",
    (file) => {
      const source = read(file);
      expect(source.match(/\basClient\(request, token, "clientReact",/g)).toHaveLength(2);
      expect(source).not.toMatch(/\b(asOwner|asFolderGuest|asBrandGuest|asGuestLock)\(/);
      expect(source).not.toMatch(/notifyAfterGuestWrite|notify/);
      expect(source.indexOf("isCrossSite(request)")).toBeLessThan(source.indexOf("asClient("));
    },
  );

  it("does the work without notifying anyone either", () => {
    expect(read("lib/share/guest-reactions.ts")).not.toMatch(/notify/i);
  });
});
