import { getSnapshot, refresh } from "../store/store";
import type { ProjectShare } from "../store/types";
import { whenSaved } from "../workspace-client/workspace-store";

/** Reads of the workspace a link made in another tab may take to show here, at most. */
const READS = 3;

/** The project's review link as this tab holds it, with its secrets; null without one. */
export function storedShare(projectId: string): ProjectShare | null {
  const state = getSnapshot();
  if (state.status !== "ready") return null;
  return state.data.projects.find((project) => project.id === projectId)?.share ?? null;
}

/**
 * The project's review link after another tab or browser linked it first (`alreadyLinked`):
 * reads the workspace until this tab has it with its secrets (a read raced by a save of this
 * tab's is thrown away, so it may take another). Null when it never shows (revoked meanwhile).
 */
export async function rereadShare(projectId: string): Promise<ProjectShare | null> {
  for (let read = 0; read < READS; read += 1) {
    await whenSaved();
    await refresh();
    const share = storedShare(projectId);
    if (share) return share;
  }
  return null;
}
