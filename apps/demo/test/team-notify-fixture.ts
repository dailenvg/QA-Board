import { expect } from "vitest";
import type { Database } from "@/lib/db/database";
import type { Queryable } from "@/lib/share/migrate";
import { addMentioningComment, assignComment } from "@/lib/workspace/comments";
import { personKey } from "@/lib/workspace/members/person-key";
import { createProject } from "@/lib/workspace/projects";
import { addMentioningReply } from "@/lib/workspace/replies";
import type { CommentCreate } from "@/lib/workspace/schemas";
import { addFolder, NOW, seat, URL_PROJECT } from "./workspace-fixture";

/**
 * Mention and assignment emails' tests (064): a workspace whose owner Ana and members Ben and
 * Cy are named, with one project, and writes that queue (`notify` on) as the routes do.
 */

export interface TeamWorld {
  db: Database;
  workspaceId: string;
  projectId: string;
  ana: string;
  ben: string;
  cy: string;
  /** A member's person key in this workspace, as the browser sends it. */
  key: (userId: string) => string;
}

let worlds = 0;

async function namedMember(db: Queryable, workspaceId: string, email: string, name: string) {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role, name) VALUES ($1, 'x', 'company', $2) RETURNING id",
    [email, name],
  );
  const userId = rows[0]?.id ?? "";
  await db.query(
    "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
    [userId, workspaceId],
  );
  return userId;
}

/** A new workspace: Ana (owner), Ben and Cy, and the website project `team-<n>-p1`. */
export async function teamWorld(db: Database): Promise<TeamWorld> {
  worlds += 1;
  const slug = `team-${worlds}`;
  const owner = await seat(db, slug);
  const { workspaceId } = owner;
  await db.query("UPDATE users SET name = 'Ana Ruiz' WHERE id = $1", [owner.userId]);
  const ben = await namedMember(db, workspaceId, `ben-${slug}@acme.test`, "Ben Ito");
  const cy = await namedMember(db, workspaceId, `cy-${slug}@acme.test`, "Cy Lee");
  await addFolder(db, workspaceId);
  const projectId = `${slug}-p1`;
  await createProject(db, workspaceId, URL_PROJECT(projectId), NOW);
  return {
    db,
    workspaceId,
    projectId,
    ana: owner.userId,
    ben,
    cy,
    key: (userId) => personKey(workspaceId, userId),
  };
}

interface CommentFields extends Partial<CommentCreate> {
  /** Who writes it; Ana when left out. */
  by?: string;
  /** Who it mentions, by account. */
  mentioning?: readonly string[];
}

/** A comment `id` by `by` mentioning `mentioning`, written as the route writes it, queuing. */
export async function teamComment(world: TeamWorld, id: string, fields: CommentFields = {}) {
  const { by = world.ana, mentioning = [], ...rest } = fields;
  const sent = {
    id,
    x: 10,
    y: 20,
    body: `Comment ${id}`,
    author: "Somebody",
    status: "active" as const,
    ...rest,
    mentions: mentioning.map(world.key),
  };
  const added = await addMentioningComment(
    world.db,
    world.workspaceId,
    world.projectId,
    sent,
    by,
    NOW,
    true,
  );
  expect(added.ok).toBe(true);
}

/** A reply `id` under `commentId`, as `teamComment` writes a comment. */
export async function teamReply(
  world: TeamWorld,
  commentId: string,
  id: string,
  {
    by = world.ana,
    mentioning = [],
    restore,
  }: { by?: string; mentioning?: readonly string[]; restore?: true } = {},
) {
  const sent = {
    id,
    body: `Reply ${id}`,
    author: "Somebody",
    mentions: mentioning.map(world.key),
    ...(restore ? { restore } : {}),
  };
  const target = { projectId: world.projectId, commentId };
  const added = await addMentioningReply(world.db, world.workspaceId, target, sent, by, NOW, true);
  expect(added.ok).toBe(true);
}

/** Assigns comment `id` to `to` (null: nobody) as `by`, as the route does, queuing unless told not to. */
export async function assign(
  world: TeamWorld,
  id: string,
  to: string | null,
  by: string = world.ana,
  notify = true,
) {
  const target = { workspaceId: world.workspaceId, projectId: world.projectId, id };
  const assigned = await assignComment(
    world.db,
    target,
    to === null ? null : world.key(to),
    { userId: by },
    notify,
  );
  expect(assigned.ok).toBe(true);
}

export interface MemberOutboxRow {
  user_id: string;
  kind: string;
  comment_id: string;
  reply_id: string | null;
  claimed: boolean;
  send_id: string | null;
}

export async function memberOutbox(db: Queryable, workspaceId: string): Promise<MemberOutboxRow[]> {
  const { rows } = await db.query<MemberOutboxRow>(
    `SELECT user_id::text AS user_id, kind, comment_id, reply_id, claimed_at IS NOT NULL AS claimed,
       send_id::text AS send_id
     FROM member_notifications WHERE workspace_id = $1 ORDER BY id`,
    [workspaceId],
  );
  return rows;
}

/** Moves the member's throttle back by `minutes`, as if their last email were that much older. */
export async function ageMemberThrottle(
  db: Queryable,
  world: TeamWorld,
  userId: string,
  minutes: number,
) {
  await db.query(
    `UPDATE member_notify_throttle SET last_claimed_at = last_claimed_at - make_interval(mins => $3)
     WHERE workspace_id = $1 AND user_id = $2`,
    [world.workspaceId, userId, minutes],
  );
}
