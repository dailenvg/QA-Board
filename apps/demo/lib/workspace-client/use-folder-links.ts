import { createContext, useContext, useSyncExternalStore } from "react";
import type { FolderShare } from "../workspace/types";
import { getFolderLinks, subscribeWorkspace } from "./workspace-store";

const NONE: readonly FolderShare[] = [];

/**
 * The workspace's folder links as the server rendered them (`WorkspaceStart.folderLinks`), for
 * the server render, hydration and until this tab connects.
 */
export const FolderLinksStartContext = createContext<readonly FolderShare[]>(NONE);

/**
 * The workspace's folder links with their secrets, as fresh as the rest of the workspace (the
 * 60 s poll, focus, another tab's change) and as this tab changes them. Members only.
 */
export function useFolderLinks(): readonly FolderShare[] {
  const initial = useContext(FolderLinksStartContext);
  return useSyncExternalStore(
    subscribeWorkspace,
    () => getFolderLinks() ?? initial,
    () => initial,
  );
}

/** The folder's guest link; null while it has none. */
export function useFolderShare(folderId: string): FolderShare | null {
  return useFolderLinks().find((link) => link.folderId === folderId) ?? null;
}

/** The folder link the project is on (it's on at most one: its own folder's); null if none. */
export function useFolderLinkOf(projectId: string): FolderShare | null {
  return useFolderLinks().find((link) => link.entryProjectIds.includes(projectId)) ?? null;
}
