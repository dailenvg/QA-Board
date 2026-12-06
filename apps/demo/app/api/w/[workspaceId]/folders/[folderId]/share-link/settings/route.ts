import { json } from "@/lib/share/http";
import { changeFolderLinkSettings } from "@/lib/workspace/folder-links";
import { notFound, param, readBody } from "@/lib/workspace/http";
import { folderLinkSettingsSchema, idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string };

/**
 * `PATCH { clientName }`: who the folder's guest link is for (cleaned of control characters and
 * line breaks, at most 80 characters; blank or null clears it). Its list, its lock screen, its
 * preview and every project opened through it name them, never a project link's own (D9).
 * Answers `{ clientName }` as it now stands. 404 for a folder without a link, or not in this
 * workspace; 400 for a name too long, or none sent.
 */
export const PATCH = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const body = await readBody(request, folderLinkSettingsSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const changed = await changeFolderLinkSettings(db, actor, folderId, body.value, now);
    return changed ? json(changed) : notFound();
  },
  { permission: "links.manage" },
);
