import { expect } from "vitest";
import * as replyReactionRoute from "@/app/api/s/[token]/comments/[commentId]/replies/[replyId]/reactions/[reaction]/route";
import * as commentReactionRoute from "@/app/api/s/[token]/comments/[commentId]/reactions/[reaction]/route";
import * as viewRoute from "@/app/api/s/[token]/route";
import type { Database } from "@/lib/db/database";
import type { Reactions } from "@/lib/reactions/reaction-set";
import { inlineBackend } from "@/lib/share/blob-backend";
import { createPostgresStore } from "@/lib/share/postgres-store";
import { createShare } from "@/lib/share/service";
import type { ShareStore } from "@/lib/share/store";
import type { ClientView } from "@/lib/share/types";
import { createProject } from "@/lib/workspace/projects";
import { attachShare } from "@/lib/workspace/share-links";
import { COMMENT, REPLY, STATE } from "./share-fixture";
import { addFolder, memberSeat, NOW, seat, URL_PROJECT, type Seat } from "./workspace-fixture";
import { call } from "./workspace-routes";

/**
 * Guests' comment reactions on a workspace's review link (PR 4a), through the guest routes. Call
 * `vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET)` first: reactor cookies are named from it.
 */

/** A review link of the world's project, and what its owner's browser holds for it. */
export interface ReactionLink {
  shareId: string;
  token: string;
  ownerKey: string;
}

export interface ReactionWorld {
  db: Database;
  store: ShareStore;
  /** Ana, the owner. */
  owner: Seat;
  /** Ben Ito, a member. */
  ben: Seat;
  link: ReactionLink;
}

/** The link's comments: the team's c-1 (with its reply r-1) and c-2, as the owner pushed them. */
export const LINK_STATE = {
  ...STATE,
  comments: [COMMENT, { ...COMMENT, id: "c-2" }],
  replies: [REPLY],
};

/** Posts the member's comment `id` on project `projectId`, through the team API. */
export async function teamComment(
  who: Seat,
  id: string,
  extra: Record<string, unknown> = {},
  projectId = "p1",
) {
  const posted = await call("POST", `/api/w/${who.workspaceId}/projects/${projectId}/comments`, {
    cookie: who.cookie,
    body: { id, x: 1, y: 1, body: "Bigger logo", author: "Ana", ...extra },
  });
  expect(posted.status).toBe(201);
}

/** Posts the member's reply `id` under `commentId` on p1, through the team API. */
export async function teamReply(
  who: Seat,
  commentId: string,
  id: string,
  extra: Record<string, unknown> = {},
) {
  const path = `/api/w/${who.workspaceId}/projects/p1/comments/${commentId}/replies`;
  const posted = await call("POST", path, {
    cookie: who.cookie,
    body: { id, body: "On it", author: "Ana", ...extra },
  });
  expect(posted.status).toBe(201);
}

/** A member's reaction on p1's comment (or its reply), through the team API. */
export async function memberReacts(
  who: Seat,
  commentId: string,
  reaction = "love",
  replyId?: string,
) {
  const target = replyId ? `${commentId}/replies/${replyId}` : commentId;
  const path = `/api/w/${who.workspaceId}/projects/p1/comments/${target}/reactions/${reaction}`;
  expect((await call("PUT", path, { cookie: who.cookie, body: {} })).status).toBe(204);
}

/** A new review link for `projectId` holding `state`, made now and attached. */
export async function linkFor(
  db: Database,
  owner: Seat,
  projectId: string,
  state = LINK_STATE,
): Promise<ReactionLink> {
  const created = await createShare(
    { store: createPostgresStore(db), blobs: inlineBackend },
    state,
    Date.now(),
  );
  const { shareId, token, ownerKey } = created;
  const attached = await db.transaction((tx) =>
    attachShare(tx, owner.workspaceId, projectId, { shareId, token, ownerKey }, NOW),
  );
  expect(attached.ok).toBe(true);
  return { shareId, token, ownerKey };
}

/**
 * Workspace acme: owner Ana, member Ben Ito, project p1 with the team's comments c-1 (reply r-1)
 * and c-2, all on p1's review link (`LINK_STATE`).
 */
export async function reactionWorld(db: Database, slug = "acme"): Promise<ReactionWorld> {
  const owner = await seat(db, slug);
  await db.query("UPDATE users SET name = 'Ana' WHERE id = $1", [owner.userId]);
  const ben = await memberSeat(db, owner.workspaceId, undefined, "Ben Ito");
  await addFolder(db, owner.workspaceId);
  await createProject(db, owner.workspaceId, URL_PROJECT("p1"), NOW);
  await teamComment(owner, "c-1");
  await teamComment(owner, "c-2");
  await teamReply(owner, "c-1", "r-1");
  const link = await linkFor(db, owner, "p1");
  return { db, store: createPostgresStore(db), owner, ben, link };
}

let address = 0;

export interface GuestInit {
  /** The whole `Cookie` header. */
  cookie?: string;
  body?: unknown;
  /** The request's address; a new one each time by default, so per-IP limits stay apart. */
  from?: string;
  origin?: string;
}

/** What a guest's reaction route names: a comment, or its reply, and the reaction. */
export interface GuestTarget {
  commentId: string;
  replyId?: string;
  reaction?: string;
}

/** A guest's reaction on (`PUT`) or off (`DELETE`) through the link `token`. */
export function guestReacts(
  method: "PUT" | "DELETE",
  token: string,
  { commentId, replyId, reaction = "love" }: GuestTarget,
  { cookie, body, from, origin }: GuestInit = {},
): Promise<Response> {
  address += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: "localhost",
    "x-forwarded-for": from ?? `198.51.100.${address % 250}`,
  };
  if (cookie) headers.cookie = cookie;
  headers.origin = origin ?? "http://localhost";
  const target = replyId ? `${commentId}/replies/${replyId}` : commentId;
  const request = new Request(
    `http://localhost/api/s/${token}/comments/${target}/reactions/${reaction}`,
    { method, headers, body: JSON.stringify(body ?? {}) },
  );
  if (replyId) {
    const params = Promise.resolve({ token, commentId, replyId, reaction });
    return replyReactionRoute[method](request, { params });
  }
  return commentReactionRoute[method](request, {
    params: Promise.resolve({ token, commentId, reaction }),
  });
}

/** A route's answer: its status and `reactions`. */
export async function answerOf(
  response: Response,
): Promise<{ status: number; reactions?: Reactions; error?: string }> {
  const body = (await response.json()) as { reactions?: Reactions; error?: string };
  return { status: response.status, ...body };
}

/** The reactor cookie a response sets: its name, value and attributes, lower-cased; or null. */
export function setCookieOf(
  response: Response,
): { name: string; value: string; attributes: string[] } | null {
  const header = response.headers.get("set-cookie");
  if (!header) return null;
  const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
  const [name = "", ...value] = pair.split("=");
  return { name, value: value.join("="), attributes: attributes.map((a) => a.toLowerCase()) };
}

/** `name=value`, as the browser sends a cookie back. */
export function cookieHeaderOf(response: Response): string {
  const cookie = setCookieOf(response);
  if (!cookie) throw new Error("no cookie set");
  return `${cookie.name}=${cookie.value}`;
}

/** The link as a guest with `cookie` reads it. */
export async function guestView(token: string, cookie?: string): Promise<ClientView> {
  address += 1;
  const headers: Record<string, string> = { "x-forwarded-for": `203.0.113.${address % 250}` };
  if (cookie) headers.cookie = cookie;
  const response = await viewRoute.GET(
    new Request(`http://localhost/api/s/${token}`, { headers }),
    {
      params: Promise.resolve({ token }),
    },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ClientView;
}

/** The reactions a guest's view shows on a comment, or on a reply. */
export function reactionsIn(view: ClientView, id: string): Reactions | undefined {
  const item =
    view.comments.find((comment) => comment.id === id) ??
    view.replies.find((reply) => reply.id === id);
  return item?.reactions;
}
