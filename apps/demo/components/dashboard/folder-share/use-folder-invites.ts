"use client";

import type { AskContext } from "@/lib/workspace-client/permission-copy";
import { useShareInvites, type ShareInvites } from "../../viewer/use-share-invites";
import { folderLinkSettings, type FolderLinkPatch } from "./folder-link-settings";

interface Options {
  folderId: string;
  /** Which link the chips are for: they're forgotten when it changes (revoked, recreated). */
  linkId: string | null;
  /** How many projects are on the link as the dialog shows it. */
  projects: number;
  /** Who a refusal names. */
  context: AskContext;
  /** Takes the link's new count, here and in the workspace store. */
  onSaved: (patch: FolderLinkPatch) => void;
  /** The link wasn't there any more (404): read it again, so the dialog shows it's gone. */
  onGone: () => void;
  /** A send found no project on the link (another tab took the last off): read it again. */
  onEmpty: () => void;
  /** Says a send went, in the dialog's own status: never a toast (U26). */
  onSent: (message: string) => void;
}

/**
 * Share folder's invite step (4b-4 PR 8): the project dialog's chips and Send, against the folder
 * link's invites route. A send that went takes the link's new count, so "Sent to N people so far"
 * confirms it. A send refused for an empty link says so until a project is on it again.
 */
export function useFolderInvites({
  folderId,
  linkId,
  projects,
  context,
  onSaved,
  onGone,
  onEmpty,
  onSent,
}: Options): ShareInvites {
  const { sendInvites } = folderLinkSettings({ folderId, context, onSaved, onGone, onEmpty });
  const invites = useShareInvites({ shareId: linkId, onSend: sendInvites, onSent });
  const answered = invites.failure === "empty" && projects > 0;
  return answered ? { ...invites, error: null, failure: null } : invites;
}
