import { json } from "@/lib/share/http";
import { notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { idSchema, shareReopenSchema } from "@/lib/workspace/schemas";
import { reopenReview } from "@/lib/workspace/share-links";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string };

/**
 * `POST { extend? }`: reopens the project's finished review (client
 * sign-off): clients can comment again, paused comments resume, and the
 * window is extended by `extend` (`24h`, `72h` or `7d`) when given. The
 * sign-off stays in the history. Audited once. Answers the link's review
 * state (`LinkReviewState`). 404 for a project without a link, or not in
 * this workspace; 409 `not-signed-off` when nobody has finished it (or
 * someone reopened it first); 422 `needs-extension` when the window has
 * closed too and no `extend` came; 400 for any other amount.
 */
export const POST = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const projectId = param(idSchema, params.projectId);
    if (!projectId) return notFound();
    const body = await readBody(request, shareReopenSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const reopened = await reopenReview(db, actor, projectId, body.value.extend, now);
    return reopened.ok ? json(reopened.value) : refusal(reopened.reason);
  },
  { permission: "links.manage" },
);
