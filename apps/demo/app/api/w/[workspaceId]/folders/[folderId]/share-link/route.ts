import { json } from "@/lib/share/http";
import { createFolderLink, getFolderLink, revokeFolderLink } from "@/lib/workspace/folder-links";
import { noContent, notFound, param, refusal } from "@/lib/workspace/http";
import { idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string };

/**
 * `GET`: the folder's guest link (4b-4 §5.3) with its token, the projects on it as its guests
 * see them (`entries`), and the folder's other live projects (`pending`), each with why it isn't
 * on it and, when it has a review link, that link's share and what to know before adding it:
 * `FolderShareLink`. 404 without one.
 */
export const GET = withMember<Params>(async (_request, { db, workspaceId, now }, params) => {
  const folderId = param(idSchema, params.folderId);
  const link = folderId && (await getFolderLink(db, workspaceId, folderId, now));
  return link ? json(link) : notFound();
});

/**
 * `POST`: makes the folder's guest link on the server, with no projects on it yet (201, as
 * `GET` answers it). 409 `exists` when the folder has one; 404 for an unknown folder.
 */
export const POST = withMember<Params>(
  async (_request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const created = await createFolderLink(db, { userId: user.id, workspaceId }, folderId, now);
    if (!created.ok) return refusal(created.reason);
    const link = await getFolderLink(db, workspaceId, folderId, now);
    return link ? json(link, 201) : notFound();
  },
  { permission: "links.manage" },
);

/**
 * `DELETE`: revokes the folder's guest link; it stops working at once. Each project's own review
 * link keeps working (D15). 404 without one.
 */
export const DELETE = withMember<Params>(
  async (_request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const revoked = await revokeFolderLink(db, { userId: user.id, workspaceId }, folderId, now);
    return revoked ? noContent() : notFound();
  },
  { permission: "links.manage" },
);
