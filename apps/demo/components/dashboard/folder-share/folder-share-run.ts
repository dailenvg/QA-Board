import type { RowState } from "@/lib/share-client/folder-link-runner";
import type { FolderLinkEntry } from "@/lib/workspace/types";
import type { EntryRowState } from "./folder-share-entries";

/** Where the dialog goes once a run is over, and what it shows there. */
export interface SettledRun {
  /** Rows the run couldn't add and that can be tried again or read about in View 3. */
  failures: Map<string, RowState>;
  /** Projects whose link changed under the run: their row says so, and they're never retried. */
  changed: string[];
  added: number;
  /**
   * An Add with no linking whose links changed: it stays on the Add view, those rows unticked
   * with their new flags (U39); `ticksAfterChange` keeps the rest.
   */
  stayOnAdd: boolean;
}

/**
 * Settles a run from each project's last row and the link as read after it (`pending`: the
 * projects still waiting; null if the read failed). `direct`: nothing needed a link, so no
 * View 2 showed (an Add from the Add view of already-shared projects).
 */
export function settleRun(
  rows: ReadonlyMap<string, RowState>,
  { direct, pending }: { direct: boolean; pending: ReadonlySet<string> | null },
): SettledRun {
  const failed = new Map([...rows].filter(([, state]) => state.kind === "failed"));
  const changed = [...failed]
    .filter(([, state]) => state.kind === "failed" && state.reason === "link-replaced")
    .map(([projectId]) => projectId);
  const added = [...rows.values()].filter((state) => state.kind === "added").length;
  if (!direct || changed.length === 0 || !pending) {
    return { failures: failed, changed, added, stayOnAdd: false };
  }
  return {
    failures: new Map([...failed].filter(([id]) => !changed.includes(id))),
    changed,
    added,
    stayOnAdd: true,
  };
}

/**
 * The Add view's ticks once its links changed: those still waiting stay as the member left them,
 * the changed ones come back unticked (each a deliberate choice again).
 */
export function ticksAfterChange(
  ticked: ReadonlySet<string>,
  pending: ReadonlySet<string>,
  changed: readonly string[],
): Set<string> {
  return new Set([...ticked].filter((id) => pending.has(id) && !changed.includes(id)));
}

/**
 * A row once its Remove is answered: off with Undo, holding the share the DELETE answered (the
 * pair an Undo sends back), or the share it was listed with when another tab took it off first
 * (404). Anything else leaves it on, saying it failed.
 */
export function removedRow(
  entry: FolderLinkEntry,
  result: { ok: true; value: { shareId: string } } | { ok: false; status: number },
): EntryRowState {
  if (result.ok) return { kind: "removed", shareId: result.value.shareId };
  if (result.status === 404) return { kind: "removed", shareId: entry.shareId };
  return { kind: "on", failed: true };
}

/** The PUT that puts a removed project back: the pair its Remove answered, nothing newer. */
export function undoBody(projectId: string, shareId: string) {
  return { entries: [{ projectId, shareId }] };
}
