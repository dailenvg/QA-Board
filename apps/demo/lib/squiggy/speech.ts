import { projectCommentHref } from "../comment-link";
import type { ReactionId } from "../reactions/reaction-set";
import type { SquiggyEvent } from "./events";
import {
  storageFull,
  type BusiestFolder,
  type StorageStrain,
  type WorkspaceSummary,
} from "./mood-engine";

/**
 * Squiggy's line about the workspace: storage running out (a link to the
 * Storage page), comments waiting (a link to their folder), or all resolved.
 */
export type AmbientSpeech =
  | ({ kind: "storage" } & StorageStrain)
  | { kind: "waiting"; folder: BusiestFolder; total: number }
  | { kind: "resolved" };

/**
 * A one-off line for the event Squiggy is reacting to. Plain text, except `reactions-arrived`,
 * which links to the comment it names (U19).
 */
export type ReactionSpeech =
  | { kind: "signed-in"; first: boolean }
  | { kind: "joined"; workspace: string }
  | { kind: "just-resolved" }
  | { kind: "just-created"; projectName: string }
  | { kind: "just-deleted"; undoable: boolean }
  | { kind: "just-archived" }
  | { kind: "just-approved" }
  | { kind: "just-signed-off"; name: string; projectName: string }
  | { kind: "save-failed" }
  | { kind: "just-imported"; partial: boolean }
  | { kind: "just-shared-folder"; folderName: string }
  | {
      kind: "reactions-arrived";
      reaction: ReactionId;
      count: number;
      people: number;
      subject: string;
      href: string;
    };

export type SquiggySpeech = AmbientSpeech | ReactionSpeech;

/**
 * What Squiggy has to say about the workspace, from the same summary as the
 * ambient mood: storage running out first, as that's why it's stressed. Null
 * when there's nothing specific: no projects (the welcome and the empty state
 * already ask for one), or only projects without comments.
 */
export function squiggySpeech(summary: WorkspaceSummary): AmbientSpeech | null {
  if (summary.storage) return { kind: "storage", ...summary.storage };
  if (summary.projects === 0) return null;
  if (summary.busiestFolder) {
    return { kind: "waiting", folder: summary.busiestFolder, total: summary.active };
  }
  return summary.resolved > 0 ? { kind: "resolved" } : null;
}

/**
 * The line for an event. Projects and comments come back with Undo; folders don't. Null for
 * the viewer's own comment reactions: Squiggy only says something about others' (U19). None
 * for the live site's events either: Squiggy's mood is all they show (W29).
 */
export function reactionSpeech(event: SquiggyEvent): ReactionSpeech | null {
  switch (event.type) {
    case "signed-in":
      return { kind: "signed-in", first: event.first };
    case "joined":
      return { kind: "joined", workspace: event.workspace };
    case "comment-resolved":
      return { kind: "just-resolved" };
    case "project-created":
      return { kind: "just-created", projectName: event.projectName };
    case "item-deleted":
      return { kind: "just-deleted", undoable: event.item !== "folder" };
    case "project-archived":
      return { kind: "just-archived" };
    case "stage-changed":
      return { kind: "just-approved" };
    case "review-signed-off":
      return { kind: "just-signed-off", name: event.name, projectName: event.projectName };
    case "save-failed":
      return { kind: "save-failed" };
    case "imported":
      return { kind: "just-imported", partial: event.partial };
    case "folder-shared":
      return { kind: "just-shared-folder", folderName: event.folderName };
    case "reactions-arrived":
      return {
        kind: "reactions-arrived",
        reaction: event.reaction,
        count: event.count,
        people: event.people,
        subject: event.subject,
        href: projectCommentHref(event.projectId, event.commentId),
      };
    case "reaction-added":
    case "reaction-removed":
    case "live-fallback":
    case "live-pins-lost":
    case "site-access-saved":
      return null;
  }
}

/**
 * The reaction's line while it lasts; then a `held` line (others' new reactions, kept for the
 * Overview visit), over the workspace's; then the workspace's (or null, for the usual subline).
 * A reaction without a line of its own leaves the one beneath it. While storage is full, others'
 * reactions say nothing, live or held: the full storage line shows instead (D1).
 */
export function currentSpeech(
  reaction: SquiggyEvent | null,
  summary: WorkspaceSummary | null,
  held: SquiggyEvent | null = null,
): SquiggySpeech | null {
  const full = storageFull(summary?.storage ?? null);
  const said = (event: SquiggyEvent | null): ReactionSpeech | null => {
    const speech = event && reactionSpeech(event);
    return full && speech?.kind === "reactions-arrived" ? null : speech;
  };
  return said(reaction) ?? said(held) ?? (summary ? squiggySpeech(summary) : null);
}

/** Longest project name quoted in full; longer ones are cut, so the bubble stays within the sizer. */
export const PROJECT_NAME_MAX = 32;

/**
 * `name`, or, past `PROJECT_NAME_MAX` characters, cut at the last space that
 * fits with "…" after it. A single word too long to fit is cut mid-word.
 */
export function shortProjectName(name: string): string {
  if (name.length <= PROJECT_NAME_MAX) return name;
  const room = name.slice(0, PROJECT_NAME_MAX - 1);
  const space = room.lastIndexOf(" ");
  const cut = space > 0 ? room.slice(0, space) : room;
  return `${cut.trimEnd()}…`;
}
