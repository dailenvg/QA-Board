import { json } from "@/lib/share/http";
import { notFound, param } from "@/lib/workspace/http";
import { idSchema } from "@/lib/workspace/schemas";
import { signOffHistory } from "@/lib/workspace/share-links";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; projectId: string };

/**
 * `GET`: the project's earlier client sign-offs, newest first, at most 5
 * (`SignOffHistoryEntry[]`): reopened ones, and those of links that have
 * gone, never the current link's open one. `[]` without any, also on a
 * project without a link. 404 for a project that isn't live in this workspace.
 */
export const GET = withMember<Params>(async (_request, { db, workspaceId }, params) => {
  const projectId = param(idSchema, params.projectId);
  const history = projectId && (await signOffHistory(db, workspaceId, projectId));
  return history ? json(history) : notFound();
});
