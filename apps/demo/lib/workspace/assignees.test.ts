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
import type { Database } from "../db/database";
import type { Comment } from "../store/types";
import { removeMember } from "./members/remove-member";
import { personKey } from "./members/person-key";
import { createProject } from "./projects";
import { toDate } from "./times";

/**
 * Assignees through the routes (063, D27-D29): any member assigns any comment to one active
 * member, by person key, or to nobody; the key is all the browser ever sees, and only while the
 * assignee is still a member. Removing a member clears their assignments in that workspace only.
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
  ({ db, a: owner, b: other } = await twoWorkspaces());
  holder.db = db;
  ben = await memberSeat(db, owner.workspaceId, undefined, "Ben Ito");
  cleo = await memberSeat(db, owner.workspaceId, undefined, "Cleo Park");
  await addFolder(db, owner.workspaceId);
  await createProject(db, owner.workspaceId, URL_PROJECT("p1"), NOW);
  await post(owner, "c1");
});

const commentsPath = (workspaceId = owner.workspaceId) =>
  `/api/w/${workspaceId}/projects/p1/comments`;

function post(who: Seat, id: string, extra: Record<string, unknown> = {}) {
  return call("POST", commentsPath(who.workspaceId), {
    cookie: who.cookie,
    body: { id, x: 1, y: 1, body: "Fix the logo", author: "Somebody", ...extra },
  });
}

const assign = (who: Seat, id: string, assignee: unknown, workspaceId = owner.workspaceId) =>
  call("PATCH", `${commentsPath(workspaceId)}/${id}`, { cookie: who.cookie, body: { assignee } });

async function comments(who: Seat = owner): Promise<Comment[]> {
  const listed = await call("GET", commentsPath(who.workspaceId), { cookie: who.cookie });
  return (await listed.json()) as Comment[];
}

const assigneeOf = async (id: string, who: Seat = owner) =>
  (await comments(who)).find((comment) => comment.id === id)?.assignee;

async function storedAssignee(projectId: string, id: string): Promise<string | null> {
  const { rows } = await db.query<{ assignee_id: string | null }>(
    "SELECT assignee_id FROM comments WHERE project_id = $1 AND id = $2",
    [projectId, id],
  );
  return rows[0]?.assignee_id ?? null;
}

describe("assigning a comment", () => {
  it("lets any member assign anyone's comment, as a key that never shows a user id", async () => {
    const answered = await assign(ben, "c1", keyOf(cleo));
    expect(answered.status).toBe(200);
    expect(((await answered.json()) as Comment).assignee).toBe(keyOf(cleo));
    expect(await assigneeOf("c1", cleo)).toBe(keyOf(cleo));
    expect(await storedAssignee("p1", "c1")).toBe(cleo.userId);
    const wire = JSON.stringify(await comments(ben));
    for (const seat of [owner, ben, cleo]) expect(wire).not.toContain(seat.userId);
  });

  it("reassigns and unassigns (null), and the member may assign themself", async () => {
    await assign(ben, "c1", keyOf(ben));
    expect(await assigneeOf("c1")).toBe(keyOf(ben));
    await assign(cleo, "c1", keyOf(owner));
    expect(await assigneeOf("c1")).toBe(keyOf(owner));
    const cleared = await assign(owner, "c1", null);
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).not.toHaveProperty("assignee");
    expect(await storedAssignee("p1", "c1")).toBeNull();
  });

  it("is never an edit, and moves no time a review link would hear of", async () => {
    const [before] = await comments();
    const assigned = (await (await assign(ben, "c1", keyOf(cleo))).json()) as Comment;
    expect(assigned.updatedAt).toBe(before?.updatedAt);
    expect(assigned.editedAt).toBeUndefined();
    expect(assigned.body).toBe("Fix the logo");
  });

  it("works on a team-only comment and a client's", async () => {
    await post(ben, "c2", { teamOnly: true });
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, origin)
       VALUES ('p1', 'guest', 1, 1, 'Hi', 'Cleo', 'client')`,
    );
    expect((await assign(cleo, "c2", keyOf(owner))).status).toBe(200);
    expect((await assign(cleo, "guest", keyOf(ben))).status).toBe(200);
    expect(await assigneeOf("c2")).toBe(keyOf(owner));
    expect(await assigneeOf("guest")).toBe(keyOf(ben));
  });

  it("refuses a key no active member has (422 not-a-member), and leaves the comment as it was", async () => {
    await assign(owner, "c1", keyOf(ben));
    const leaving = await memberSeat(db, owner.workspaceId, undefined, "Lea Gone");
    await db.query("UPDATE users SET deleted_at = $2, delete_after = $3 WHERE id = $1", [
      leaving.userId,
      toDate(NOW),
      toDate(NOW + 1000),
    ]);
    const removed = await memberSeat(db, owner.workspaceId, undefined, "Rémy Out");
    await db.query("DELETE FROM memberships WHERE user_id = $1", [removed.userId]);
    const strangers = [
      "A".repeat(22),
      personKey(other.workspaceId, other.userId),
      keyOf(other),
      keyOf(leaving),
      keyOf(removed),
    ];
    for (const key of strangers) {
      const refused = await assign(owner, "c1", key);
      expect(refused.status, key).toBe(422);
      expect(await refused.json()).toEqual({ error: "not-a-member" });
    }
    expect(await storedAssignee("p1", "c1")).toBe(ben.userId);
  });

  it("takes a well-formed key or null, on its own (400)", async () => {
    expect((await assign(owner, "c1", "ben")).status).toBe(400);
    expect((await assign(owner, "c1", 7)).status).toBe(400);
    const both = await call("PATCH", `${commentsPath()}/c1`, {
      cookie: owner.cookie,
      body: { assignee: keyOf(ben), priority: "must" },
    });
    expect(both.status).toBe(400);
    expect(await storedAssignee("p1", "c1")).toBeNull();
  });

  it("answers 404 for a comment that isn't there, and to anyone outside the workspace", async () => {
    expect((await assign(owner, "nope", keyOf(ben))).status).toBe(404);
    expect((await assign(other, "c1", keyOf(ben))).status).toBe(404);
    expect((await assign(other, "c1", null)).status).toBe(404);
    expect(await storedAssignee("p1", "c1")).toBeNull();
  });

  it("is lost with a trashed project: a 404, as for its other comments", async () => {
    await db.query("UPDATE projects SET deleted_at = $1 WHERE id = 'p1'", [toDate(NOW)]);
    expect((await assign(owner, "c1", keyOf(ben))).status).toBe(404);
  });
});

describe("an assignee who leaves", () => {
  it("reads as unassigned once their account is leaving, while the row stays", async () => {
    await assign(owner, "c1", keyOf(ben));
    await db.query("UPDATE users SET deleted_at = $2, delete_after = $3 WHERE id = $1", [
      ben.userId,
      toDate(NOW),
      toDate(NOW + 1000),
    ]);
    expect(await assigneeOf("c1")).toBeUndefined();
    expect(await storedAssignee("p1", "c1")).toBe(ben.userId);
  });

  it("is cleared by their removal, in that workspace only (D29)", async () => {
    // Ben is in the other workspace too, with a comment there assigned to him.
    await db.query(
      "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
      [ben.userId, other.workspaceId],
    );
    await addFolder(db, other.workspaceId, "f2");
    await createProject(db, other.workspaceId, { ...URL_PROJECT("q1", "f2") }, NOW);
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, origin, assignee_id)
       VALUES ('q1', 'elsewhere', 1, 1, 'Hi', 'Ana', 'team', $1)`,
      [ben.userId],
    );
    await post(owner, "c2");
    await createProject(db, owner.workspaceId, URL_PROJECT("p2"), NOW);
    await db.query("UPDATE projects SET deleted_at = $1 WHERE id = 'p2'", [toDate(NOW)]);
    await db.query(
      `INSERT INTO comments (project_id, id, x, y, body, author_name, origin, assignee_id)
       VALUES ('p2', 'trashed', 1, 1, 'Hi', 'Ana', 'team', $1)`,
      [ben.userId],
    );
    await assign(owner, "c1", keyOf(ben));
    await assign(owner, "c2", keyOf(cleo));

    const actor = { userId: owner.userId, workspaceId: owner.workspaceId };
    expect(await removeMember(db, actor, ben.userId, NOW)).toEqual({ ok: true });
    expect(await storedAssignee("p1", "c1")).toBeNull();
    expect(await storedAssignee("p2", "trashed"), "a trashed project's too").toBeNull();
    expect(await storedAssignee("p1", "c2"), "someone else's stays").toBe(cleo.userId);
    expect(await storedAssignee("q1", "elsewhere"), "another workspace's stays").toBe(ben.userId);
  });

  it("is cleared everywhere if the user row is deleted by hand (a purge keeps it)", async () => {
    await assign(owner, "c1", keyOf(ben));
    await db.query("DELETE FROM sessions WHERE user_id = $1", [ben.userId]);
    await db.query("DELETE FROM users WHERE id = $1", [ben.userId]);
    expect(await storedAssignee("p1", "c1")).toBeNull();
    expect((await comments())[0]).toMatchObject({ id: "c1", body: "Fix the logo" });
  });
});
