import { reviewClosed } from "@/lib/share/review-window";
import type { FolderLinkEntry, FolderLinkPending, FolderShareLink } from "@/lib/workspace/types";

/**
 * A row of "On the link" while the dialog is open (U40): on the link (a failed Remove says so),
 * on its way off, or off with an inline Undo, which sends back the share the Remove answered.
 */
export type EntryRowState =
  | { kind: "on"; failed?: true }
  | { kind: "removing"; shareId: string }
  | { kind: "removed"; shareId: string; undoing?: true; failed?: true };

/** Rows the dialog changed, by project: the rest are on the link as the server said. */
export type EntryOverlay = ReadonlyMap<string, { entry: FolderLinkEntry; state: EntryRowState }>;

/** Off the link here: on its way off, or off with Undo. */
const isOff = (state: EntryRowState | undefined) => state !== undefined && state.kind !== "on";

export interface ListedEntry {
  entry: FolderLinkEntry;
  state: EntryRowState;
}

/**
 * The rows to list, by name: the server's entries, and the ones removed here, which stay in
 * place with Undo until the dialog closes, even once a read no longer lists them.
 */
export function listedEntries(
  entries: readonly FolderLinkEntry[],
  overlay: EntryOverlay,
  nameOf: (projectId: string) => string,
): ListedEntry[] {
  const listed = new Map<string, ListedEntry>(
    entries.map((entry) => [
      entry.projectId,
      { entry, state: overlay.get(entry.projectId)?.state ?? { kind: "on" } },
    ]),
  );
  for (const [projectId, changed] of overlay) {
    if (!listed.has(projectId) && isOff(changed.state)) listed.set(projectId, changed);
  }
  return [...listed.values()].sort(
    (a, b) =>
      nameOf(a.entry.projectId).localeCompare(nameOf(b.entry.projectId)) ||
      a.entry.projectId.localeCompare(b.entry.projectId),
  );
}

/** "On the link ({n})": the listed rows still on it. */
export function onLinkCount(listed: readonly ListedEntry[]): number {
  return listed.filter((row) => !isOff(row.state)).length;
}

/** A project on the link takes comments at `now`: open, and its window not over since the read. */
const takesComments = (entry: FolderLinkEntry, now: number) =>
  entry.closure === "open" && !reviewClosed(entry.reviewEndsAt, now);

/**
 * The invite step's notice (D6): there are projects on the link, and none takes comments (each
 * closed, paused or finished). It never stops a send, and an empty link has no notice.
 */
export function noneTakesComments(listed: readonly ListedEntry[], now: number): boolean {
  const on = listed.filter((row) => !isOff(row.state));
  return on.length > 0 && !on.some((row) => takesComments(row.entry, now));
}

/** "Not on the link yet ({n})": the server's, and those removed here (counted once). */
export function notOnLinkCount(pending: readonly FolderLinkPending[], overlay: EntryOverlay) {
  const removed = [...overlay].filter(([, changed]) => isOff(changed.state)).map(([id]) => id);
  const waiting = pending.filter((entry) => !removed.includes(entry.projectId)).length;
  return waiting + removed.length;
}

/** The projects on the link as this dialog shows them: what the card chips and notice read. */
export function entryIdsShown(listed: readonly ListedEntry[]): string[] {
  return listed
    .filter((row) => !isOff(row.state))
    .map((row) => row.entry.projectId)
    .sort();
}

/**
 * Where focus goes when a row leaves (an Undo refused for a changed link, U40): the next row's
 * action, else the previous row's, else the list's disclosure (null).
 */
export function focusAfterLeaving(listed: readonly ListedEntry[], projectId: string) {
  const at = listed.findIndex((row) => row.entry.projectId === projectId);
  if (at < 0) return null;
  return listed[at + 1]?.entry.projectId ?? listed[at - 1]?.entry.projectId ?? null;
}

/**
 * The link once an Undo put a project back: its entry on the link again, under the share the
 * Remove answered, and no longer waiting. A read since the Remove (another Undo's refetch) no
 * longer lists it, so the row would otherwise vanish as its overlay goes.
 */
export function linkAfterUndo(
  link: FolderShareLink,
  entry: FolderLinkEntry,
  shareId: string,
): FolderShareLink {
  const others = link.entries.filter((item) => item.projectId !== entry.projectId);
  return {
    ...link,
    entries: [...others, { ...entry, shareId }],
    pending: link.pending.filter((item) => item.projectId !== entry.projectId),
  };
}
