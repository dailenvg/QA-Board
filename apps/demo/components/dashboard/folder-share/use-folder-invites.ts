"use client";

import { useState } from "react";
import type { AskContext } from "@/lib/workspace-client/permission-copy";
import type { InviteChip } from "../../viewer/invite-chips";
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

export interface FolderInvites extends ShareInvites {
  /** The last send's "Invite sent to …" for the line under Send, until the field changes. */
  sent: string | null;
  /** Forgets it: the text typed changed. */
  clearSent: () => void;
}

/**
 * Share folder's invite step (4b-4 PR 8): the project dialog's chips and Send, against the folder
 * link's invites route. A send that went takes the link's new count, so "Sent to N people so far"
 * confirms it, and says so under Send until the chips or the text typed change, or the link does.
 * A send refused for an empty link says so until a project is on it again, and any refusal goes
 * with the link it was about.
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
}: Options): FolderInvites {
  const [sent, setSent] = useState<{ linkId: string | null; message: string } | null>(null);
  /** The link the last refusal was about (none yet: this one, with nothing to forget). */
  const [refusedOn, setRefusedOn] = useState(linkId);
  const { sendInvites } = folderLinkSettings({ folderId, context, onSaved, onGone, onEmpty });
  const invites = useShareInvites({
    shareId: linkId,
    onSend: async (addresses) => {
      const result = await sendInvites(addresses);
      if (!result.ok) setRefusedOn(linkId);
      return result;
    },
    onSent: (message) => {
      setSent({ linkId, message });
      onSent(message);
    },
  });
  const clearSent = () => setSent(null);
  // A refusal about a link that's gone isn't the new link's; nor is an empty one once it has one.
  const answered =
    invites.failure !== null &&
    (refusedOn !== linkId || (invites.failure === "empty" && projects > 0));
  return {
    ...invites,
    ...(answered ? { error: null, failure: null } : {}),
    setChips: (chips: InviteChip[]) => {
      clearSent();
      invites.setChips(chips);
    },
    sent: sent?.linkId === linkId ? sent.message : null,
    clearSent,
  };
}
