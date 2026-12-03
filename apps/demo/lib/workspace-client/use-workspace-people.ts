import { createContext, useContext, useSyncExternalStore } from "react";
import type { Person } from "../workspace/types";
import { getWorkspacePeople, subscribeWorkspace } from "./workspace-store";

/**
 * The workspace's active members as the server rendered them (`WorkspaceData.people`), for the
 * server render, hydration and until this tab connects. Null outside `WorkspaceProvider`.
 */
export const PeopleStartContext = createContext<readonly Person[] | null>(null);

/**
 * The workspace's active members, the signed-in one marked `you`, as fresh as the rest of the
 * workspace (the 60 s poll, focus). Null outside a workspace (a review link), even in a tab that
 * was in one before: mentions and their filter are hidden there.
 */
export function useWorkspacePeople(): readonly Person[] | null {
  const initial = useContext(PeopleStartContext);
  return useSyncExternalStore(
    subscribeWorkspace,
    () => (initial ? (getWorkspacePeople() ?? initial) : null),
    () => initial,
  );
}
