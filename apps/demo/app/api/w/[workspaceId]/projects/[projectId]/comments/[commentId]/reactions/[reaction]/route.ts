import { noContent, notFound, param } from "@/lib/workspace/http";
import { setReaction, unsetReaction } from "@/lib/workspace/reactions";
import { idSchema, reactionIdSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string; commentId: string; reaction: string };

function target(params: Params) {
  const projectId = param(idSchema, params.projectId);
  const commentId = param(idSchema, params.commentId);
  const reaction = param(reactionIdSchema, params.reaction);
  return projectId && commentId && reaction
    ? { target: { projectId, commentId, replyId: null }, reaction }
    : null;
}

/**
 * `PUT {}`: puts the member's reaction on the comment, any comment of a live project, team-only,
 * resolved and archived ones included; once only, so a repeat changes nothing. 404 for an
 * unknown project, comment or reaction, or a trashed project. Never emails anyone.
 */
export const PUT = withMember<Params>(async (_request, { db, user, workspaceId, now }, params) => {
  const found = target(params);
  const set =
    found && (await setReaction(db, workspaceId, found.target, found.reaction, user.id, now));
  return set ? noContent() : notFound();
});

/** `DELETE {}`: takes the member's own reaction off the comment; 204 whether or not it was on. */
export const DELETE = withMember<Params>(async (_request, { db, user, workspaceId }, params) => {
  const found = target(params);
  const unset =
    found && (await unsetReaction(db, workspaceId, found.target, found.reaction, user.id));
  return unset ? noContent() : notFound();
});
