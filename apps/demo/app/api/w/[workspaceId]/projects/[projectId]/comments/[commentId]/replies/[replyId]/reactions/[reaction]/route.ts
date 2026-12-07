import { noContent, notFound, param } from "@/lib/workspace/http";
import { setReaction, unsetReaction } from "@/lib/workspace/reactions";
import { idSchema, reactionIdSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = {
  workspaceId: string;
  projectId: string;
  commentId: string;
  replyId: string;
  reaction: string;
};

function target(params: Params) {
  const projectId = param(idSchema, params.projectId);
  const commentId = param(idSchema, params.commentId);
  const replyId = param(idSchema, params.replyId);
  const reaction = param(reactionIdSchema, params.reaction);
  return projectId && commentId && replyId && reaction
    ? { target: { projectId, commentId, replyId }, reaction }
    : null;
}

/**
 * `PUT {}`: puts the member's reaction on the reply, as on a comment; 404 unless the reply is
 * under that comment. Never emails anyone.
 */
export const PUT = withMember<Params>(async (_request, { db, user, workspaceId, now }, params) => {
  const found = target(params);
  const set =
    found && (await setReaction(db, workspaceId, found.target, found.reaction, user.id, now));
  return set ? noContent() : notFound();
});

/** `DELETE {}`: takes the member's own reaction off the reply; 204 whether or not it was on. */
export const DELETE = withMember<Params>(async (_request, { db, user, workspaceId }, params) => {
  const found = target(params);
  const unset =
    found && (await unsetReaction(db, workspaceId, found.target, found.reaction, user.id));
  return unset ? noContent() : notFound();
});
