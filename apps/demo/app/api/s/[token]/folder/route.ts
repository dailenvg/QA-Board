import { folderClientView } from "@/lib/share/folder-listing";
import { json } from "@/lib/share/http";
import { asFolderGuest } from "@/lib/share/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * `GET`: a folder link's list (`FolderClientView`), by its own token only: the company, the
 * folder's name, the folder link's client name, and the projects on it now by name, each through
 * its own review link (a protected one by name and kind only). 404 like an unknown link for any
 * other token; 401 `password-required` behind the folder link's own password (PR 7).
 */
export async function GET(request: Request, { params }: Params) {
  const { token } = await params;
  return asFolderGuest(request, token, "clientRead", async ({ services, link }) =>
    json(await folderClientView(services.store, link, token, Date.now())),
  );
}
