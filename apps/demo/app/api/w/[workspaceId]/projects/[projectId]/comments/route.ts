import { userAgentOf } from "@/lib/client-info/schema";
import { notifyAfterMemberWrite } from "@/lib/notify/after-member-write";
import { json } from "@/lib/share/http";
import { addComment, addMentioningComment, listComments } from "@/lib/workspace/comments";
import { notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { takesLiveComments } from "@/lib/workspace/live-flag";
import { isLiveProject } from "@/lib/workspace/projects";
import { findGuestComment } from "@/lib/workspace/share-links";
import { commentCreateSchema, idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string };

/** `GET`: the project's comments, oldest first; the signed-in member's are `mine`. */
export const GET = withMember<Params>(async (_request, { db, user, workspaceId }, params) => {
  const projectId = param(idSchema, params.projectId);
  if (!projectId || !(await isLiveProject(db, workspaceId, projectId))) return notFound();
  return json(await listComments(db, workspaceId, projectId, user.id));
});

/**
 * `POST`: a new comment by the signed-in member (201), under their own name
 * whatever `author` says (it's only used while they have none). With
 * `fromShare`, a guest's comment pulled from the project's review link, saved
 * without an author account, with its words, name, position, creation time
 * and last edit as the link holds them (whatever the body says); 404 unless
 * a guest posted that comment there.
 * Its snapshot or page must be the project's (422 `unknown-surface`); 409
 * when the id is taken. One placed on the live site (`live`) needs live
 * websites on, with a live domain (422 `live-off`, D43, F5), an Undo's
 * `restore` too: deletes are hard, so nothing shows it was there. A guest's
 * takes its place on the live site from the link, which checked it when they
 * posted, so it's copied even once live websites are off: comments already
 * placed on live sites are kept (W52). A
 * member's `clientInfo` is kept with the request's user agent, unless it
 * brings its own (an Undo putting back what was recorded).
 * A member's `mentions` (person keys, never with `fromShare`) are stored with
 * it, in one transaction (`addMentioningComment`), and each member it
 * mentions is emailed after the response (`notifyAfterMemberWrite`), unless
 * it's an Undo's `restore`; without them nothing about mentions is read or
 * locked.
 */
export const POST = withMember<Params>(async (request, { db, user, workspaceId, now }, params) => {
  const projectId = param(idSchema, params.projectId);
  if (!projectId || !(await isLiveProject(db, workspaceId, projectId))) return notFound();
  const body = await readBody(request, commentCreateSchema);
  if (!body.ok) return body.response;
  const { fromShare, ...comment } = body.value;
  if (comment.live && !fromShare && !(await takesLiveComments(db, workspaceId))) {
    return refusal("live-off");
  }
  const guest = fromShare ? await findGuestComment(db, workspaceId, projectId, comment.id) : null;
  if (fromShare && !guest) return notFound();
  const author = guest ? null : user.id;
  const clientInfo = comment.clientInfo && {
    ...comment.clientInfo,
    userAgent: comment.clientInfo.userAgent ?? userAgentOf(request),
  };
  const sent = { ...comment, clientInfo };
  const { mentions } = sent;
  const added =
    mentions === undefined
      ? await addComment(db, workspaceId, projectId, sent, author, now, guest)
      : await addMentioningComment(db, workspaceId, projectId, { ...sent, mentions }, user.id, now);
  if (!added.ok) return refusal(added.reason);
  if (mentions !== undefined && sent.restore !== true) notifyAfterMemberWrite(workspaceId);
  return json(added.value, 201);
});
