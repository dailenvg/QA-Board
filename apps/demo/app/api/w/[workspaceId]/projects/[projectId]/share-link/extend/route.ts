import { json } from "@/lib/share/http";
import { notFound, param, readBody, refusal } from "@/lib/workspace/http";
import { idSchema, shareExtendSchema } from "@/lib/workspace/schemas";
import { extendReview } from "@/lib/workspace/share-links";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string };

/**
 * `POST { by }`: extends the project's review link by `24h`, `72h` or `7d`,
 * from the later of now and the window's current end, so a closed review
 * opens again. Paused comments stay paused. Audited. Answers the link's
 * review state (`LinkReviewState`). 404 for a project without a link, or not
 * in this workspace; 422 `no-limit` on a link without a limit; 400 for any
 * other amount.
 */
export const POST = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const projectId = param(idSchema, params.projectId);
    if (!projectId) return notFound();
    const body = await readBody(request, shareExtendSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const extended = await extendReview(db, actor, projectId, body.value.by, now);
    return extended.ok ? json(extended.value) : refusal(extended.reason);
  },
  { permission: "links.manage" },
);
