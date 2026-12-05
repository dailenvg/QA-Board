import { json } from "@/lib/share/http";
import { listFolderLinks } from "@/lib/workspace/folder-links";
import { loadWorkspace } from "@/lib/workspace/load-workspace";
import type { WorkspaceSnapshot } from "@/lib/workspace/types";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string };

/**
 * `GET`: everything the workspace shows, in one read, with its folder links and their secrets
 * (`WorkspaceSnapshot`). Members only.
 */
export const GET = withMember<Params>(async (_request, { db, membership, user, workspaceId }) => {
  const snapshot: WorkspaceSnapshot = {
    ...(await loadWorkspace(db, membership, user.id)),
    folderLinks: await listFolderLinks(db, workspaceId),
  };
  return json(snapshot);
});
