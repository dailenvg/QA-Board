import { useContext } from "react";
import { ViewerBackendContext } from "@/lib/viewer-backend/backend";
import { useWorkspacePeople } from "@/lib/workspace-client/use-workspace-people";
import type { Person } from "@/lib/workspace/types";

/**
 * Who the viewer can mention, and whose mentions it marks: the workspace's people, in the team's
 * viewer only. Null for a review link's guest, who never mentions and sees mentions as plain
 * words (D21, D23), and outside a workspace: no picker and no marks then.
 */
export function useMentionPeople(): readonly Person[] | null {
  const backend = useContext(ViewerBackendContext);
  const people = useWorkspacePeople();
  return backend?.role === "owner" ? people : null;
}
