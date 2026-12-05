import { can } from "@/lib/auth/permissions";
import { notifyAfterMemberWrite } from "@/lib/notify/after-member-write";
import { json } from "@/lib/share/http";
import { noContent, notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { changeReply, deleteReply, setReplyTeamOnly } from "@/lib/workspace/replies";
import { idSchema, replyPatchSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string; commentId: string; replyId: string };

function ids(params: Params) {
  const projectId = param(idSchema, params.projectId);
  const commentId = param(idSchema, params.commentId);
  const id = param(idSchema, params.replyId);
  return projectId && commentId && id ? { projectId, commentId, id } : null;
}

/**
 * `PATCH { body, mentions? }`: changes the words of the caller's own reply,
 * and with `mentions`, who they mention; those newly mentioned are emailed
 * after the response. Nobody edits anyone else's, the
 * owner included, nor a client's. 404 for a reply the caller may not change,
 * as for one that isn't there: its words and mentions stay.
 *
 * `PATCH { teamOnly }`: makes a team reply team only or shows it to clients
 * (its author or the owner), under a comment clients see; making it team
 * only takes it off the review link at once (`setReplyTeamOnly`).
 */
export const PATCH = withMember<Params>(
  async (request, { db, user, membership, workspaceId, now }, params) => {
    const target = ids(params);
    if (!target) return notFound();
    const body = await readBody(request, replyPatchSchema);
    if (!body.ok) return body.response;
    const { body: words, teamOnly, mentions } = body.value;
    if (teamOnly !== undefined) {
      const actor = { userId: user.id, canModerate: can(membership, "comment.moderate") };
      const changed = await setReplyTeamOnly(db, workspaceId, target, teamOnly, actor);
      return changed.ok ? json(changed.value) : refusal(changed.reason);
    }
    if (words === undefined) return notFound();
    const reply = await changeReply(db, workspaceId, target, { body: words, mentions }, now, {
      userId: user.id,
    });
    if (!reply) return notFound();
    if (mentions !== undefined) notifyAfterMemberWrite(workspaceId);
    return json(reply);
  },
);

/**
 * `DELETE`: the author deletes their own reply; the owner, anyone's
 * (`comment.moderate`), a client's included. 404 for one the caller may not
 * delete, as for one that isn't there.
 */
export const DELETE = withMember<Params>(
  async (_request, { db, user, membership, workspaceId }, params) => {
    const target = ids(params);
    const actor = { userId: user.id, canModerate: can(membership, "comment.moderate") };
    const deleted = target !== null && (await deleteReply(db, workspaceId, target, actor));
    return deleted ? noContent() : notFound();
  },
);
