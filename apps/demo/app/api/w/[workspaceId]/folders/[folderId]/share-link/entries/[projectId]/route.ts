import { json } from "@/lib/share/http";
import { removeFolderEntry } from "@/lib/workspace/folder-links";
import { notFound, param } from "@/lib/workspace/http";
import { idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string; projectId: string };

/**
 * `DELETE`: takes a project off the folder's guest link. Answers `{ shareId }`, the share its
 * entry named, which an Undo sends back as it was (`PUT …/entries`). 404 without the link or
 * without that project on it.
 */
export const DELETE = withMember<Params>(
  async (_request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    const projectId = param(idSchema, params.projectId);
    if (!folderId || !projectId) return notFound();
    const actor = { userId: user.id, workspaceId };
    const removed = await removeFolderEntry(db, actor, folderId, projectId, now);
    return removed ? json(removed) : notFound();
  },
  { permission: "links.manage" },
);
