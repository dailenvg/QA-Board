import { json } from "@/lib/share/http";
import { notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { idSchema, sharePauseSchema } from "@/lib/workspace/schemas";
import { setCommentsPaused } from "@/lib/workspace/share-links";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string };

/**
 * `PUT { paused }`: pauses (true) or resumes (false) comments on the
 * project's review link. While paused, guests can read but can't comment,
 * reply, edit or take snapshots. Audited when it changes. Answers the link's
 * review state (`LinkReviewState`). 404 for a project without a link, or not
 * in this workspace; 409 `signed-off` for a pause while a client has finished
 * the review (Reopen resumes anyway; resuming is always taken); 400 for
 * anything but a boolean.
 */
export const PUT = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const projectId = param(idSchema, params.projectId);
    if (!projectId) return notFound();
    const body = await readBody(request, sharePauseSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const changed = await setCommentsPaused(db, actor, projectId, body.value.paused, now);
    return changed.ok ? json(changed.value) : refusal(changed.reason);
  },
  { permission: "links.manage" },
);
