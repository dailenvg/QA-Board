import { FOLDERS_HREF, folderHref, isAccountPath, isFoldersPath } from "@/lib/routes";
import { ancestorsOf } from "@/lib/store/folders";
import type { Folder } from "@/lib/store/types";

/** What the app layout's header says about the open page. */
export interface AppPage {
  /** The page's name; null while the workspace that knows it (a folder's) loads. */
  title: string | null;
  /** The page above a folder's: the folder it sits in, else Folders. Null on the bar's own pages. */
  back: { href: string; name: string } | null;
}

/**
 * The page at `pathname`, for the header: `folderId` is the folder a folder's page shows, and
 * `folders` the workspace's (null while it loads). An unknown folder goes by its section's name.
 */
export function appPage(
  pathname: string,
  folderId: string | null,
  folders: readonly Folder[] | null,
): AppPage {
  if (isAccountPath(pathname)) return { title: "Account", back: null };
  if (!isFoldersPath(pathname)) return { title: "Overview", back: null };
  if (folderId === null) return { title: "Folders", back: null };
  const folder = folders?.find((entry) => entry.id === folderId);
  const parent = folders ? ancestorsOf(folders, folderId).at(-1) : undefined;
  return {
    title: folder?.name ?? (folders ? "Folders" : null),
    back: parent
      ? { href: folderHref(parent.id), name: parent.name }
      : { href: FOLDERS_HREF, name: "Folders" },
  };
}
