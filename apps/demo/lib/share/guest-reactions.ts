import { NextResponse } from "next/server";
import type { ReactionId } from "../reactions/reaction-set";
import { failure, json, NO_STORE, notFound, readJson } from "./http";
import {
  newReactorValue,
  presentedReactor,
  reactorCookieName,
  reactorCookieOptions,
  reactorKey,
} from "./reactor-cookie";
import type { ShareContext } from "./routes";
import { guestReactionSchema, itemIdSchema, reactionIdSchema } from "./schemas";
import { setClientReaction } from "./service";
import type { LinkReactionTarget } from "./types";

/**
 * The work of a guest's comment reaction routes (`…/reactions/<id>` under a comment or a reply),
 * once `asClient` has opened the link. Each answers the target's reactions as the guest now sees
 * them: `200 { reactions }`.
 */

/** What a reaction route's path names, as its params give it. */
export interface ReactionPath {
  commentId: string;
  /** Missing on a comment's own route. */
  replyId?: string;
  reaction: string;
}

/** The target and reaction a path names; null when any of it isn't one. */
function parsePath({
  commentId,
  replyId,
  reaction,
}: ReactionPath): { target: LinkReactionTarget; reaction: ReactionId } | null {
  const id = reactionIdSchema.safeParse(reaction);
  const ids = replyId === undefined ? [commentId] : [commentId, replyId];
  if (!id.success || !ids.every((value) => itemIdSchema.safeParse(value).success)) return null;
  return { target: { commentId, replyId: replyId ?? null }, reaction: id.data };
}

/**
 * `PUT { name? }`: the guest's reaction on. Their reactor cookie for the link is sent back with
 * a fresh 90 days, made now when the request has none (or none that's right).
 */
export async function putGuestReaction(
  request: Request,
  { services, share }: ShareContext,
  path: ReactionPath,
): Promise<Response> {
  const parsed = parsePath(path);
  if (!parsed) return notFound();
  const body = await readJson(request, guestReactionSchema);
  if (!body.ok) return body.response;
  const value = presentedReactor(request.headers.get("cookie"), share.id) ?? newReactorValue();
  const actor = { key: reactorKey(value), name: body.value.name };
  const set = await setClientReaction(
    services,
    share,
    parsed.target,
    parsed.reaction,
    true,
    actor,
    Date.now(),
  );
  if (!set.ok) return failure(set);
  const response = NextResponse.json({ reactions: set.value }, { headers: NO_STORE });
  const options = reactorCookieOptions(new URL(request.url));
  response.cookies.set(reactorCookieName(share.id), value, options);
  return response;
}

/**
 * `DELETE {}`: the guest's reaction off. Without their reactor cookie for the link there's
 * nothing of theirs to take back: 204, and nothing changes.
 */
export async function deleteGuestReaction(
  request: Request,
  { services, share }: ShareContext,
  path: ReactionPath,
): Promise<Response> {
  const parsed = parsePath(path);
  if (!parsed) return notFound();
  const value = presentedReactor(request.headers.get("cookie"), share.id);
  if (!value) return new Response(null, { status: 204, headers: NO_STORE });
  const unset = await setClientReaction(
    services,
    share,
    parsed.target,
    parsed.reaction,
    false,
    { key: reactorKey(value) },
    Date.now(),
  );
  return unset.ok ? json({ reactions: unset.value }) : failure(unset);
}
