import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import {
  addFolder,
  memberSeat,
  NOW,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import { findMembership } from "../auth/memberships";
import type { Database } from "../db/database";
import type { Comment, Reply } from "../store/types";
import { loadWorkspace } from "./load-workspace";
import { personKey } from "./members/person-key";
import { MENTION_CAP } from "./mentions";
import { createProject } from "./projects";
import { toDate } from "./times";

/**
 * Mentions through the routes (062, D21-D26): who a comment or a reply mentions travels as person
 * keys, is replaced only by a write that carries it, belongs to the words (the author's alone),
 * and names active members only.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

let db: Database;
let owner: Seat;
let ben: Seat;
let cleo: Seat;
let other: Seat;

const keyOf = (seat: Seat) => personKey(owner.workspaceId, seat.userId);

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  let b: Seat;
  ({ db, a: owner, b } = await twoWorkspaces());
  other = b;
  holder.db = db;
  await db.query("UPDATE users SET name = 'Dailen' WHERE id = $1", [owner.userId]);
  ben = await memberSeat(db, owner.workspaceId, undefined, "Ben Ito");
  cleo = await memberSeat(db, owner.workspaceId, undefined, "Cleo Park");
  await addFolder(db, owner.workspaceId);
  await createProject(db, owner.workspaceId, URL_PROJECT("p1"), NOW);
});

const commentsPath = (rest = "") => `/api/w/${owner.workspaceId}/projects/p1/comments${rest}`;
const repliesPath = (commentId: string, rest = "") => commentsPath(`/${commentId}/replies${rest}`);

function post(who: Seat, id: string, extra: Record<string, unknown> = {}) {
  return call("POST", commentsPath(), {
    cookie: who.cookie,
    body: { id, x: 1, y: 1, body: "Hi @Ben Ito", author: "Somebody", ...extra },
  });
}

const patch = (who: Seat, id: string, body: unknown) =>
  call("PATCH", commentsPath(`/${id}`), { cookie: who.cookie, body });

function reply(who: Seat, commentId: string, id: string, extra: Record<string, unknown> = {}) {
  return call("POST", repliesPath(commentId), {
    cookie: who.cookie,
    body: { id, body: "Over to @Cleo Park", author: "Somebody", ...extra },
  });
}

const patchReply = (who: Seat, commentId: string, id: string, body: unknown) =>
  call("PATCH", repliesPath(commentId, `/${id}`), { cookie: who.cookie, body });

async function comments(who: Seat = owner): Promise<Comment[]> {
  return (await (await call("GET", commentsPath(), { cookie: who.cookie })).json()) as Comment[];
}

async function replies(who: Seat = owner): Promise<Reply[]> {
  const membership = await findMembership(db, who.userId, owner.workspaceId);
  if (!membership) throw new Error("no membership");
  return (await loadWorkspace(db, membership, who.userId)).replies;
}

async function stored(): Promise<Array<{ comment_id: string; reply_id: string | null }>> {
  const { rows } = await db.query<{ comment_id: string; reply_id: string | null; user_id: string }>(
    "SELECT comment_id, reply_id, user_id FROM comment_mentions ORDER BY comment_id, reply_id, user_id",
  );
  return rows;
}

const mentionsOf = (list: readonly { id: string; mentions?: string[] }[], id: string) =>
  list.find((item) => item.id === id)?.mentions;

describe("a comment's mentions", () => {
  it("are stored with the comment and come back as keys, never user ids", async () => {
    const posted = await post(owner, "c1", { mentions: [keyOf(ben), keyOf(cleo)] });
    expect(posted.status).toBe(201);
    expect(await posted.json()).toMatchObject({ mentions: [keyOf(ben), keyOf(cleo)] });
    const listed = await comments(ben);
    expect(mentionsOf(listed, "c1")?.sort()).toEqual([keyOf(ben), keyOf(cleo)].sort());
    expect(JSON.stringify(listed)).not.toContain(ben.userId);
    expect(JSON.stringify(listed)).not.toContain(cleo.userId);
  });

  it("drop unknown keys, the author's own, repeats and another workspace's members", async () => {
    const strangerKey = personKey(other.workspaceId, other.userId);
    const posted = await post(owner, "c1", {
      mentions: [keyOf(owner), "A".repeat(22), keyOf(ben), keyOf(ben), strangerKey],
    });
    expect(posted.status).toBe(201);
    expect(((await posted.json()) as Comment).mentions).toEqual([keyOf(ben)]);
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: ben.userId }]);
  });

  it("keep the first 20 and drop the rest without a word", async () => {
    const crowd: Seat[] = [];
    for (let i = 0; i < MENTION_CAP + 2; i += 1) {
      crowd.push(await memberSeat(db, owner.workspaceId, undefined, `Member ${i}`));
    }
    const posted = await post(owner, "c1", { mentions: crowd.map(keyOf) });
    expect(posted.status).toBe(201);
    expect(((await posted.json()) as Comment).mentions).toEqual(crowd.slice(0, 20).map(keyOf));
    expect(await stored()).toHaveLength(MENTION_CAP);
  });

  it("refuse a malformed key, and never come with a client's comment", async () => {
    expect((await post(owner, "c1", { mentions: ["not a key"] })).status).toBe(400);
    expect((await post(owner, "guest-1", { fromShare: true, mentions: [keyOf(ben)] })).status).toBe(
      400,
    );
    expect(await stored()).toEqual([]);
  });

  it("are replaced by an edit that carries them, and left as they are by one that doesn't", async () => {
    await post(owner, "c1", { mentions: [keyOf(ben)] });
    const words = await patch(owner, "c1", { body: "Hi @Ben Ito, see this" });
    expect(words.status).toBe(200);
    expect(((await words.json()) as Comment).mentions).toEqual([keyOf(ben)]);
    expect(await stored()).toHaveLength(1);
    const swapped = await patch(owner, "c1", { body: "Hi @Cleo Park", mentions: [keyOf(cleo)] });
    expect(((await swapped.json()) as Comment).mentions).toEqual([keyOf(cleo)]);
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: cleo.userId }]);
    const cleared = await patch(owner, "c1", { body: "Hi all", mentions: [] });
    expect(await cleared.json()).not.toHaveProperty("mentions");
    expect(await stored()).toEqual([]);
  });

  it("keep a mention that stays as it was made", async () => {
    await post(owner, "c1", { mentions: [keyOf(ben)] });
    await db.query("UPDATE comment_mentions SET created_at = $1", [toDate(NOW)]);
    await patch(owner, "c1", {
      body: "@Ben Ito and @Cleo Park",
      mentions: [keyOf(cleo), keyOf(ben)],
    });
    const { rows } = await db.query<{ user_id: string; created_at: Date }>(
      "SELECT user_id, created_at FROM comment_mentions WHERE user_id = $1",
      [ben.userId],
    );
    expect(rows[0]?.created_at.getTime()).toBe(NOW);
  });

  it("belong to the words: anyone but the author gets a 404, and the set stays", async () => {
    await post(ben, "c1", { mentions: [keyOf(cleo)] });
    for (const who of [owner, cleo]) {
      const refused = await patch(who, "c1", { body: "Hijacked", mentions: [keyOf(owner)] });
      expect(refused.status).toBe(404);
    }
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: cleo.userId }]);
    expect((await comments())[0]?.body).toBe("Hi @Ben Ito");
  });

  it("change only with the words", async () => {
    await post(owner, "c1");
    for (const body of [
      { mentions: [keyOf(ben)] },
      { status: "resolved", mentions: [keyOf(ben)] },
      { teamOnly: true, body: "x", mentions: [keyOf(ben)] },
    ]) {
      expect((await patch(owner, "c1", body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });

  it("come back with an Undo that restores the comment", async () => {
    await post(owner, "c1", { createdAt: NOW - 5_000, mentions: [keyOf(ben)] });
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: ben.userId }]);
    // A retried Undo is the comment already there: nothing changes.
    expect(
      (await post(owner, "c1", { createdAt: NOW - 5_000, mentions: [keyOf(cleo)] })).status,
    ).toBe(409);
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: ben.userId }]);
  });

  it("leave out a removed member or a leaving account, whose mention reads as words (D25)", async () => {
    await post(owner, "c1", { mentions: [keyOf(ben), keyOf(cleo)] });
    await db.query("DELETE FROM memberships WHERE user_id = $1", [ben.userId]);
    await db.query("UPDATE users SET deleted_at = $2, delete_after = $3 WHERE id = $1", [
      cleo.userId,
      toDate(NOW),
      toDate(NOW + 1000),
    ]);
    expect(mentionsOf(await comments(), "c1")).toBeUndefined();
    expect(await stored(), "the rows stay, as history").toHaveLength(2);
    // Nor can they be mentioned now.
    const posted = await post(owner, "c2", { mentions: [keyOf(ben), keyOf(cleo)] });
    expect(await posted.json()).not.toHaveProperty("mentions");
  });
});

describe("a reply's mentions", () => {
  beforeEach(async () => {
    await post(owner, "c1", { mentions: [keyOf(ben)] });
  });

  it("are stored apart from the comment's, and come back with the reply", async () => {
    const posted = await reply(ben, "c1", "r1", { mentions: [keyOf(cleo), keyOf(ben)] });
    expect(posted.status).toBe(201);
    expect(((await posted.json()) as Reply).mentions).toEqual([keyOf(cleo)]);
    expect(mentionsOf(await replies(), "r1")).toEqual([keyOf(cleo)]);
    expect(mentionsOf(await comments(), "c1")).toEqual([keyOf(ben)]);
    expect(await stored()).toEqual([
      { comment_id: "c1", reply_id: "r1", user_id: cleo.userId },
      { comment_id: "c1", reply_id: null, user_id: ben.userId },
    ]);
  });

  it("are replaced by the author's edit, a 404 for anyone else's, and left by an edit without them", async () => {
    await reply(ben, "c1", "r1", { mentions: [keyOf(cleo)] });
    expect((await patchReply(owner, "c1", "r1", { body: "x", mentions: [] })).status).toBe(404);
    expect(mentionsOf(await replies(), "r1")).toEqual([keyOf(cleo)]);
    await patchReply(ben, "c1", "r1", { body: "Over to @Cleo Park now" });
    expect(mentionsOf(await replies(), "r1")).toEqual([keyOf(cleo)]);
    const swapped = await patchReply(ben, "c1", "r1", {
      body: "Over to @Dailen",
      mentions: [keyOf(owner)],
    });
    expect(((await swapped.json()) as Reply).mentions).toEqual([keyOf(owner)]);
    expect((await patchReply(ben, "c1", "r1", { teamOnly: true, mentions: [] })).status).toBe(400);
  });

  it("never come with a client's reply", async () => {
    const refused = await reply(owner, "c1", "k-1", { fromShare: true, mentions: [keyOf(ben)] });
    expect(refused.status).toBe(400);
  });

  it("go with the reply and with the comment", async () => {
    await reply(ben, "c1", "r1", { mentions: [keyOf(cleo)] });
    await call("DELETE", repliesPath("c1", "/r1"), { cookie: ben.cookie });
    expect(await stored()).toEqual([{ comment_id: "c1", reply_id: null, user_id: ben.userId }]);
    await call("DELETE", commentsPath("/c1"), { cookie: owner.cookie });
    expect(await stored()).toEqual([]);
  });
});

describe("the workspace's people", () => {
  it("are its active members by key, the signed-in one marked, with no user ids", async () => {
    await memberSeat(db, owner.workspaceId, undefined, null);
    const leaving = await memberSeat(db, owner.workspaceId, undefined, "Lea Gone");
    await db.query("UPDATE users SET deleted_at = $2, delete_after = $3 WHERE id = $1", [
      leaving.userId,
      toDate(NOW),
      toDate(NOW + 1000),
    ]);
    const membership = await findMembership(db, ben.userId, owner.workspaceId);
    if (!membership) throw new Error("no membership");
    const { people } = await loadWorkspace(db, membership, ben.userId);
    expect(people.map(({ name, you }) => [name, you])).toEqual([
      ["Ben Ito", true],
      ["Cleo Park", false],
      ["Dailen", false],
      [null, false],
    ]);
    expect(people.find((person) => person.name === "Cleo Park")?.key).toBe(keyOf(cleo));
    const wire = JSON.stringify(people);
    for (const seat of [owner, ben, cleo, leaving]) expect(wire).not.toContain(seat.userId);
  });
});
