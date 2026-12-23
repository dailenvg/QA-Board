import { can } from "@/lib/auth/permissions";
import { notifyAfterMemberWrite } from "@/lib/notify/after-member-write";
import { notifyEnabled } from "@/lib/notify/notify-enabled";
import { json } from "@/lib/share/http";
import {
  assignComment,
  changeComment,
  deleteComment,
  moveComment,
  replaceLiveAnchor,
  setCommentTeamOnly,
} from "@/lib/workspace/comments";
import { noContent, notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { takesLiveComments } from "@/lib/workspace/live-flag";
import { discardLinkFiles } from "@/lib/workspace/share-links";
import { commentPatchSchema, idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string; commentId: string };

function ids(params: Params) {
  const projectId = param(idSchema, params.projectId);
  const commentId = param(idSchema, params.commentId);
  return projectId && commentId ? { projectId, commentId } : null;
}

/**
 * `PATCH { body?, mentions?, status?, priority?, crop? }`: edits, resolves or reopens the
 * comment, sets or clears (null) its priority, or adds its crop. Any member
 * resolves, reopens and sets the priority; the text and crop are the author's alone. Resolving a client's comment also locks it on the
 * review link (`changeComment`). `mentions`, only with `body`, replaces who
 * the words mention, and those newly mentioned are emailed after the
 * response. 404 for a comment the patch may not change, as for one that
 * isn't there: its words and mentions stay.
 *
 * `PATCH { teamOnly }`, on its own: makes it team only or shows it to clients
 * (its author or the owner). Making it team only takes it off the review
 * link at once, with its team replies and crop; 409 `has-client-replies`
 * once a client has replied to it (`setCommentTeamOnly`).
 *
 * `PATCH { position, cropPin? }`, on its own: moves the pin on its surface
 * (its team author, or the owner on anyone's), audited (`moveComment`). 404
 * for anyone else, and for a website comment from before snapshots.
 *
 * `PATCH { live }`, on its own: places a live pin again (W47b, D18) on a new route and element,
 * with the same rights as a move; its crop, words and thread stay (`replaceLiveAnchor`). 404 for
 * anyone else, and for a comment that isn't on the live site. Live websites must be on, with a
 * live domain (422 `live-off`, as a new live comment).
 *
 * `PATCH { assignee, restore? }`, on its own: assigns it to the active member
 * whose person key it is, or to nobody (null); any member, on any comment
 * (`assignComment`). A new assignee other than the caller is emailed after
 * the response, unless it's an Undo's `restore`. 422 `not-a-member` for a
 * key no active member has.
 */
export const PATCH = withMember<Params>(
  async (request, { db, user, membership, workspaceId, now }, params) => {
    const target = ids(params);
    if (!target) return notFound();
    const body = await readBody(request, commentPatchSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, canModerate: can(membership, "comment.moderate") };
    const where = { workspaceId, projectId: target.projectId, id: target.commentId };
    const { position, cropPin, assignee, restore } = body.value;
    if (assignee !== undefined) {
      const notify = notifyEnabled() && restore !== true;
      const assigned = await assignComment(db, where, assignee, actor, notify);
      if (!assigned.ok) return refusal(assigned.reason);
      if (notify && assignee !== null) notifyAfterMemberWrite(workspaceId);
      return json(assigned.value);
    }
    if (body.value.live) {
      if (!(await takesLiveComments(db, workspaceId))) return refusal("live-off");
      const placed = await replaceLiveAnchor(db, where, body.value.live, now, actor);
      return placed.ok ? json(placed.value) : refusal(placed.reason);
    }
    if (position) {
      const moved = await moveComment(db, where, { position, cropPin }, now, actor);
      return moved.ok ? json(moved.value) : refusal(moved.reason);
    }
    if (body.value.teamOnly !== undefined) {
      const changed = await setCommentTeamOnly(db, where, body.value.teamOnly, now, actor);
      if (!changed.ok) return refusal(changed.reason);
      await discardLinkFiles(changed.value.discard);
      return json(changed.value.value);
    }
    const comment = await changeComment(
      db,
      workspaceId,
      target.projectId,
      target.commentId,
      body.value,
      now,
      actor,
    );
    if (!comment) return notFound();
    if (body.value.mentions !== undefined) notifyAfterMemberWrite(workspaceId);
    return json(comment);
  },
);

/**
 * `DELETE`: the author deletes their own comment; the owner, anyone's
 * (`comment.moderate`), a client's included. 404 for one the caller may not
 * delete, as for one that isn't there.
 */
export const DELETE = withMember<Params>(
  async (_request, { db, user, membership, workspaceId }, params) => {
    const target = ids(params);
    const actor = { userId: user.id, canModerate: can(membership, "comment.moderate") };
    const deleted =
      target !== null &&
      (await deleteComment(db, workspaceId, target.projectId, target.commentId, actor));
    return deleted ? noContent() : notFound();
  },
);
