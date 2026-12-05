import type { LinkTask } from "@/lib/share-client/folder-link-runner";
import { isArchived } from "@/lib/store/archive";
import type { Project, SquintData } from "@/lib/store/types";
import type { ClientCommentActivity, FolderLinkPending } from "@/lib/workspace/types";
import { projectKind, type ProjectKind } from "../project-source";

/** What a member should know before putting an already-shared project on the link (D5). */
export interface SharedFlags {
  /** The share it's linked by now: what an Add names (Rev 3, B1). */
  shareId: string;
  /** Its project link's own client name; null without one. */
  clientName: string | null;
  clientComments: number;
  hasPassword: boolean;
  finished: boolean;
}

/** One project the dialog can put on the folder link: it needs a link (`shared` null), or has one. */
export interface ShareRow {
  projectId: string;
  name: string;
  kind: ProjectKind;
  shared: SharedFlags | null;
}

/** The folder's live, unarchived projects directly in it (D2), by name. */
function projectsIn(data: SquintData, folderId: string): Project[] {
  return data.projects
    .filter((project) => project.folderId === folderId && !isArchived(project))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * The rows before the folder has a link (View 1), from the workspace this tab holds: each
 * project's link and its flags as of the last read. Client comments count the ones pulled and
 * those still waiting on the link.
 */
export function rowsFromWorkspace(
  data: SquintData,
  folderId: string,
  activity: readonly ClientCommentActivity[],
): ShareRow[] {
  return projectsIn(data, folderId).map((project) => {
    const { share } = project;
    const pulled = data.comments.filter(
      (comment) => comment.projectId === project.id && comment.fromClient,
    ).length;
    const waiting = activity.find((entry) => entry.projectId === project.id)?.waiting.length ?? 0;
    return {
      projectId: project.id,
      name: project.name,
      kind: projectKind(project.source),
      shared: share
        ? {
            shareId: share.id,
            clientName: share.clientName ?? null,
            clientComments: pulled + waiting,
            hasPassword: share.passwordSetAt !== undefined,
            finished: share.signOff !== undefined,
          }
        : null,
    };
  });
}

/**
 * The rows of the Add view (U39): the folder's projects not on the link, as the server answered
 * them (`pending`), named as this tab holds them. A replaced link counts as already shared (its
 * new link may be another client's). One this tab doesn't hold yet waits for the next read.
 */
export function rowsFromPending(
  pending: readonly FolderLinkPending[],
  data: SquintData,
): ShareRow[] {
  const byId = new Map(data.projects.map((project) => [project.id, project]));
  return pending.flatMap((entry): ShareRow[] => {
    const project = byId.get(entry.projectId);
    if (!project) return [];
    const row = { projectId: project.id, name: project.name, kind: projectKind(project.source) };
    if (entry.reason === "unlinked") return [{ ...row, shared: null }];
    const { shareId, clientName, clientComments, hasPassword, finished } = entry;
    return [{ ...row, shared: { shareId, clientName, clientComments, hasPassword, finished } }];
  });
}

/** Whether an already-shared project carries anything to know before adding it (D5). */
export function hasFlags({ clientName, clientComments, hasPassword, finished }: SharedFlags) {
  return clientName !== null || clientComments > 0 || hasPassword || finished;
}

/** The two groups: those needing a link, and those already shared, warning rows first (U27). */
export function groupRows(rows: readonly ShareRow[]) {
  const needsLink = rows.filter((row) => row.shared === null);
  const shared = rows.filter((row) => row.shared !== null);
  const flagged = shared.filter((row) => row.shared && hasFlags(row.shared));
  const quiet = shared.filter((row) => row.shared && !hasFlags(row.shared));
  return { needsLink, shared: [...flagged, ...quiet] };
}

/**
 * What's ticked when the view opens: every project that needs a link (a new link has no other
 * guests, so nothing is exposed), none that's already shared (each is a deliberate choice).
 */
export function initialTicks(rows: readonly ShareRow[]): Set<string> {
  return new Set(rows.filter((row) => row.shared === null).map((row) => row.projectId));
}

/**
 * The work for the ticked rows: a link for each that needs one, an add for each already shared,
 * with the share it was seen with. Empty with nothing ticked: an Add at 0 sends nothing.
 */
export function tasksFor(rows: readonly ShareRow[], ticked: ReadonlySet<string>): LinkTask[] {
  return rows
    .filter((row) => ticked.has(row.projectId))
    .map(({ projectId, shared }): LinkTask =>
      shared ? { projectId, step: "add", shareId: shared.shareId } : { projectId, step: "link" },
    );
}

/**
 * The folder's projects not on its link, as the folder page shows them (U30, U42): live,
 * unarchived, directly in the folder and not among the link's entries. None without a link.
 */
export function idsOffLink(
  data: SquintData,
  folderId: string,
  entryProjectIds: readonly string[] | null,
): string[] {
  if (!entryProjectIds) return [];
  const on = new Set(entryProjectIds);
  return projectsIn(data, folderId)
    .filter((project) => !on.has(project.id))
    .map((project) => project.id);
}

/**
 * Where the Add view goes once its read lands: it stays while any project it can list waits,
 * else back to the link (View 3), where the counts are current, rather than an empty Add view
 * (another tab added them all, or the notice was out of date).
 */
export function viewAfterAddRead(rows: readonly ShareRow[]): "add" | "ready" {
  return rows.length > 0 ? "add" : "ready";
}
