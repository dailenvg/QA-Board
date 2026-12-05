import { userAgentOf } from "@/lib/client-info/schema";
import { notifyAfterMemberWrite } from "@/lib/notify/after-member-write";
import { json } from "@/lib/share/http";
import { notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { isLiveProject } from "@/lib/workspace/projects";
import { addMentioningReply, addReply, type ReplyAuthor } from "@/lib/workspace/replies";
import { findGuestReply } from "@/lib/workspace/share-links";
import { idSchema, replyCreateSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string; commentId: string };

/**
 * `POST`: a reply by the signed-in member (201) to the comment, active or
 * resolved, under their own name whatever `author` says (it's only used
 * while they have none). The comment stays as it is. 404 for an unknown
 * project or comment, 409 when the id is taken. A member's `clientInfo` is
 * kept with the request's user agent, unless it brings its own (an Undo
 * putting back what was recorded). With `fromShare`, a guest's reply pulled
 * from the project's review link, saved without an author account, with its
 * words, name, time and browser details as the link holds them (whatever the
 * body says); 404 unless a guest posted that reply there, under this comment.
 * A member's `mentions` (person keys, never with `fromShare`) are stored with
 * it, in one transaction (`addMentioningReply`), and each member it mentions
 * is emailed after the response, unless it's an Undo's `restore`.
 */
export const POST = withMember<Params>(async (request, { db, user, workspaceId, now }, params) => {
  const projectId = param(idSchema, params.projectId);
  const commentId = param(idSchema, params.commentId);
  if (!projectId || !commentId || !(await isLiveProject(db, workspaceId, projectId))) {
    return notFound();
  }
  const body = await readBody(request, replyCreateSchema);
  if (!body.ok) return body.response;
  const { fromShare, ...reply } = body.value;
  const guest = fromShare
    ? await findGuestReply(db, workspaceId, projectId, commentId, reply.id)
    : null;
  if (fromShare && !guest) return notFound();
  const clientInfo = reply.clientInfo && {
    ...reply.clientInfo,
    userAgent: reply.clientInfo.userAgent ?? userAgentOf(request),
  };
  const sent = { ...reply, clientInfo };
  const { mentions } = sent;
  const author: ReplyAuthor = guest ? { kind: "client", guest } : { kind: "team", userId: user.id };
  const added =
    mentions === undefined
      ? await addReply(db, workspaceId, projectId, commentId, sent, author, now)
      : await addMentioningReply(
          db,
          workspaceId,
          { projectId, commentId },
          { ...sent, mentions },
          user.id,
          now,
        );
  if (!added.ok) return refusal(added.reason);
  if (mentions !== undefined && sent.restore !== true) notifyAfterMemberWrite(workspaceId);
  return json(added.value, 201);
});
