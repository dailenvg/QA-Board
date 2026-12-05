import { json } from "@/lib/share/http";
import { addFolderEntries } from "@/lib/workspace/folder-links";
import { notFound, param, readBody } from "@/lib/workspace/http";
import { folderEntriesSchema, idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string };

/**
 * `PUT { entries: [{ projectId, shareId }] }` (at most 100, each project once): adds projects
 * to the folder's guest link, each pinned to the share the member saw it linked by. Answers
 * `{ results: [{ projectId, outcome }] }` in the order sent: `added`, or why not
 * (`not-in-folder`, `unlinked`, `link-replaced`: nothing written for it). 404 without a link.
 */
export const PUT = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const body = await readBody(request, folderEntriesSchema);
    if (!body.ok) return body.response;
    const actor = { userId: user.id, workspaceId };
    const results = await addFolderEntries(db, actor, folderId, body.value.entries, now);
    return results ? json({ results }) : notFound();
  },
  { permission: "links.manage" },
);
