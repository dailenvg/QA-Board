import { childFolders } from "@/lib/store/folders";
import type { Folder, SquintData } from "@/lib/store/types";

/** Names the summary's list, under the page's title in both layouts. */
export const FOLDERS_SUMMARY_LABEL = "Folders summary";

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * What Folders says under its title: "9 folders", "13 projects". Top-level folders, and projects
 * that aren't archived (`active`). Nothing with no projects at all (`all`), archived or not: the
 * page is its short guide then.
 */
export function foldersSummary(
  folders: readonly Folder[],
  active: SquintData,
  all: SquintData,
): string[] {
  if (all.projects.length === 0) return [];
  return [
    plural(childFolders(folders, null).length, "folder"),
    plural(active.projects.length, "project"),
  ];
}
