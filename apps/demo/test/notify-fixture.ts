import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Database } from "@/lib/db/database";
import type { BatchOutcome, KeyedBatchSender, OutgoingEmail } from "@/lib/email/resend";
import type { NotifyDeps } from "@/lib/notify/notify-deps";
import { inlineBackend } from "@/lib/share/blob-backend";
import { migrate, type Queryable } from "@/lib/share/migrate";
import { createPostgresStore } from "@/lib/share/postgres-store";
import type { ShareServices } from "@/lib/share/server";
import {
  addClientComment,
  addClientReply,
  clientShare,
  createShare,
  setClientReaction,
  signOffReview,
  type ClientCommentInput,
} from "@/lib/share/service";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import type { ShareRecord } from "@/lib/share/types";
import { attachShare } from "@/lib/workspace/share-links";
import { createProject } from "@/lib/workspace/projects";
import { adaptPglite } from "./pglite";
import { PGlite } from "@electric-sql/pglite";
import { freshSchema, TEST_DATABASE_URL } from "./postgres";
import { STATE } from "./share-fixture";
import {
  addFolder,
  NOW,
  seat,
  TEST_AUTH_SECRET,
  URL_PROJECT,
  type Seat,
} from "./workspace-fixture";

/** Client activity emails' tests: a workspace's linked project, its guests, and a fake Resend. */

export const SITE = "https://squint.test";

/** What the flush renders with: never a real key, never a real send. */
export const NOTIFY_ENV = {
  AUTH_URL: SITE,
  AUTH_SECRET: TEST_AUTH_SECRET,
  EMAIL_FROM: "Squint <hello@squint.test>",
};

export interface Sent {
  emails: OutgoingEmail[];
  key: string;
}

/** A sender that records each batch and answers `outcomes` in turn, then "sent". */
export function fakeSender(...outcomes: BatchOutcome[]): KeyedBatchSender & { sent: Sent[] } {
  const sent: Sent[] = [];
  const send: KeyedBatchSender = (emails, { idempotencyKey }) => {
    sent.push({ emails: [...emails], key: idempotencyKey });
    return Promise.resolve(outcomes.shift() ?? { kind: "sent" });
  };
  return Object.assign(send, { sent });
}

export function notifyTestDeps(
  send: KeyedBatchSender = fakeSender(),
  cap = 40,
  teamCap = 20,
): NotifyDeps {
  return { env: NOTIFY_ENV, send, cap, teamCap, now: () => NOW };
}

/** PGlite always, and Postgres too when `TEST_DATABASE_URL` is set; `close` after each. */
export const notifyDatabases: Array<
  [string, () => Promise<{ db: Database; close: () => Promise<void> }>]
> = [
  [
    "PGlite",
    async () => {
      const db = adaptPglite(new PGlite());
      await migrate(db);
      return { db, close: () => Promise.resolve() };
    },
  ],
  ...(TEST_DATABASE_URL
    ? [
        [
          "Postgres",
          async () => {
            const fresh = await freshSchema(TEST_DATABASE_URL as string, 10);
            await migrate(fresh.db);
            return { db: fresh.db, close: () => fresh.close() };
          },
        ] as [string, () => Promise<{ db: Database; close: () => Promise<void> }>],
      ]
    : []),
];

export interface NotifyWorld {
  db: Database;
  owner: Seat;
  workspaceId: string;
  projectId: string;
  services: ShareServices;
  share: ShareRecord;
  shareId: string;
  /** The link's token, for the guest routes. */
  token: string;
  /** The link's owner key: with the token, what attaching it again takes. */
  ownerKey: string;
}

let worlds = 0;

/**
 * A new workspace (owner signed in) with a website project linked to a
 * review link made `at`, whose store enqueues (`notify`) unless told not to.
 * The link holds `STATE`'s snapshot (1280 px wide: Desktop) and no comments.
 */
export async function notifyWorld(
  db: Database,
  { notify = true, at = NOW }: { notify?: boolean; at?: number } = {},
): Promise<NotifyWorld> {
  worlds += 1;
  const slug = `notify-${worlds}`;
  const owner = await seat(db, slug);
  await addFolder(db, owner.workspaceId);
  const services = {
    store: createPostgresStore(db, false, { notify: () => notify }),
    blobs: inlineBackend,
  };
  return linkProject(db, owner, services, `${slug}-p1`, at);
}

/** A website project in the owner's workspace, linked to a new review link made `at`. */
async function linkProject(
  db: Database,
  owner: Seat,
  services: ShareServices,
  projectId: string,
  at: number,
): Promise<NotifyWorld> {
  await createProject(db, owner.workspaceId, URL_PROJECT(projectId), NOW);
  const created = await createShare(services, { ...STATE, comments: [], replies: [] }, at);
  const proof = { shareId: created.shareId, token: created.token, ownerKey: created.ownerKey };
  await db.transaction((tx) =>
    attachShare(tx, owner.workspaceId, projectId, proof, at, TEST_AUTH_SECRET),
  );
  const share = await clientShare(services.store, created.token, at);
  if (!share) throw new Error("the link didn't open");
  return {
    db,
    owner,
    workspaceId: owner.workspaceId,
    projectId,
    services,
    share,
    shareId: created.shareId,
    token: created.token,
    ownerKey: created.ownerKey,
  };
}

/** Another linked project (`p<n>`) in `world`'s workspace, its guests posting through the same store. */
export function anotherProject(world: NotifyWorld, n: number): Promise<NotifyWorld> {
  const projectId = world.projectId.replace(/-p1$/, `-p${n}`);
  return linkProject(world.db, world.owner, world.services, projectId, NOW);
}

/** A guest's comment through the service, at `at` (after the link was made). */
export async function guestComment(
  world: NotifyWorld,
  id: string,
  fields: Partial<ClientCommentInput> = {},
  { at = NOW + 1000, crop = null }: { at?: number; crop?: Uint8Array | null } = {},
) {
  const input: ClientCommentInput = {
    id,
    x: 10,
    y: 20,
    body: `Comment ${id}`,
    author: "Cleo",
    snapshotId: "snap-1",
    ...fields,
  };
  const added = await addClientComment(world.services, world.share, input, crop, at);
  expect(added.ok).toBe(true);
}

export async function guestReply(
  world: NotifyWorld,
  id: string,
  commentId: string,
  author = "Dev",
) {
  const reply = { id, commentId, body: `Reply ${id}`, author };
  const added = await addClientReply(world.services, world.share, reply, NOW + 2000);
  expect(added.ok).toBe(true);
}

/**
 * A guest's reaction through the service (or `on: false`, taking it back) on `commentId`, or on
 * its reply `replyId`. The service dates it at the link's own clock, inside its review window; a
 * reaction that went live here is then moved to `minutesAgo` before the database's now, where a
 * digest's span can find it. Reacting again under another name changes only the name.
 */
export async function guestReaction(
  world: NotifyWorld,
  commentId: string,
  reaction: ReactionId = "love",
  {
    key = "guest-a",
    name,
    replyId = null,
    on = true,
    minutesAgo = 5,
  }: {
    key?: string;
    name?: string;
    replyId?: string | null;
    on?: boolean;
    minutesAgo?: number;
  } = {},
) {
  const at = NOW + 1000;
  const set = await setClientReaction(
    world.services,
    world.share,
    { commentId, replyId },
    reaction,
    on,
    { key, name },
    at,
  );
  expect(set.ok).toBe(true);
  await world.db.query(
    `UPDATE squint_share_reactions SET reacted_at = now() - make_interval(mins => $3)
     WHERE share_id = $1 AND reacted_at = $2`,
    [world.shareId, new Date(at), minutesAgo],
  );
}

export async function guestSignOff(world: NotifyWorld, note: string | null = "Looks good.") {
  const input = { id: randomUUID(), name: "Cleo", note };
  const signed = await signOffReview(world.services, world.share, input, NOW + 3000);
  expect(signed.ok).toBe(true);
  return input.id;
}

export interface OutboxRow {
  kind: string;
  item_id: string;
  claimed: boolean;
  send_id: string | null;
}

export async function outbox(db: Queryable, workspaceId: string): Promise<OutboxRow[]> {
  const { rows } = await db.query<OutboxRow>(
    `SELECT kind, item_id, claimed_at IS NOT NULL AS claimed, send_id FROM guest_notifications
     WHERE workspace_id = $1 ORDER BY id`,
    [workspaceId],
  );
  return rows;
}

export interface SendRow {
  id: string;
  state: string;
  attempts: number;
  email_count: number;
  last_error: string | null;
  emails: Array<OutgoingEmail & { userId: string }>;
  /** Seconds from the database's now() to `next_attempt_at`. */
  due_in: number;
}

export async function sends(db: Queryable, workspaceId: string): Promise<SendRow[]> {
  const { rows } = await db.query<SendRow>(
    `SELECT id, state, attempts, email_count, last_error, emails,
       extract(epoch FROM next_attempt_at - now())::float8 AS due_in
     FROM notify_sends WHERE workspace_id = $1 ORDER BY created_at, id`,
    [workspaceId],
  );
  return rows;
}

/** Moves the project's throttle back by `minutes`, as if its last claim were that much older. */
export async function ageThrottle(db: Queryable, world: NotifyWorld, minutes: number) {
  await db.query(
    `UPDATE notify_throttle SET last_claimed_at = last_claimed_at - make_interval(mins => $3)
     WHERE workspace_id = $1 AND project_id = $2`,
    [world.workspaceId, world.projectId, minutes],
  );
}

/** Makes the send due now, as if its wait had passed. */
export async function makeDue(db: Queryable, sendId: string) {
  await db.query(
    "UPDATE notify_sends SET next_attempt_at = now() - interval '1 second' WHERE id = $1",
    [sendId],
  );
}

/** A member of the workspace with `choice` saved, or the role default when null. */
export async function memberWith(
  db: Queryable,
  workspaceId: string,
  email: string,
  choice: "off" | "immediate" | "daily" | null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', 'company') RETURNING id",
    [email],
  );
  const userId = rows[0]?.id ?? "";
  await db.query(
    "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
    [userId, workspaceId],
  );
  if (choice) await setChoice(db, userId, workspaceId, choice);
  return userId;
}

export async function setChoice(
  db: Queryable,
  userId: string,
  workspaceId: string,
  choice: "off" | "immediate" | "daily",
) {
  await db.query(
    `INSERT INTO member_notification_settings (user_id, workspace_id, guest_activity)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, workspace_id) DO UPDATE SET guest_activity = EXCLUDED.guest_activity`,
    [userId, workspaceId, choice],
  );
}

/**
 * Moves every outbox row and digest claim back by `minutes`, as if that much
 * time had passed: enough (past the digest's `SETTLE`) for what came just now
 * to fall inside the next digest's span.
 */
export async function letTimePass(db: Queryable, minutes = 3) {
  await db.query(
    "UPDATE guest_notifications SET created_at = created_at - make_interval(mins => $1)",
    [minutes],
  );
  await db.query(
    `UPDATE member_notification_settings
     SET digest_sent_through = digest_sent_through - make_interval(mins => $1)
     WHERE digest_sent_through IS NOT NULL`,
    [minutes],
  );
}

/**
 * An untried send of `kind` frozen straight into `notify_sends` (no outbox), one email per
 * account in `userIds`, as a flush or a digest freezes them: for the kinds a test doesn't flush.
 */
export async function untriedSend(
  db: Queryable,
  kind: "batch" | "digest" | "team",
  workspaceId: string,
  userIds: readonly string[],
): Promise<string> {
  const id = randomUUID();
  const emails = userIds.map((userId) => ({
    userId,
    to: `${userId}@acme.test`,
    subject: kind,
    text: kind,
    html: `<p>${kind}</p>`,
  }));
  await db.query(
    `INSERT INTO notify_sends (id, kind, workspace_id, emails, email_count, state)
     VALUES ($1, $2, $3, $4::jsonb, $5, 'pending')`,
    [id, kind, workspaceId, JSON.stringify(emails), emails.length],
  );
  return id;
}
