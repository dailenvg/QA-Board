import { json } from "@/lib/share/http";
import { changeFolderLinkPassword } from "@/lib/workspace/folder-links";
import { notFound, param, readBody } from "@/lib/workspace/http";
import { folderLinkPasswordSchema, idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string };

/**
 * `PUT { password }`: sets or changes the password guests of the folder's link must enter before
 * they see its list or any project on it (8 to 128 characters, kept as typed), or with null
 * removes it. Every folder pass issued before stops working; projects' own passwords still apply
 * inside (D8). Answers `{ hasPassword, passwordSetAt }`, never the password or its hash. 404 for
 * a folder without a link, or not in this workspace; 400 for a password too short or too long.
 */
export const PUT = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const body = await readBody(request, folderLinkPasswordSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const changed = await changeFolderLinkPassword(db, actor, folderId, body.value.password, now);
    return changed ? json(changed) : notFound();
  },
  { permission: "links.manage" },
);
