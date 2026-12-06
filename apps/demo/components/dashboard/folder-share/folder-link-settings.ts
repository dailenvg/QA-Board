"use client";

import { storedClientName } from "@/lib/share/client-name";
import { inviteResult, type InviteResult, type InvitesSent } from "@/lib/share-client/invites";
import { requestDirect, type Result } from "@/lib/store/store";
import { passwordRefusal } from "@/lib/workspace-client/mutations";
import {
  notAllowedMessage,
  notAllowedPermission,
  type AskContext,
} from "@/lib/workspace-client/permission-copy";
import type { FolderShareLink, SharePasswordState } from "@/lib/workspace/types";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";

interface Options {
  folderId: string;
  /** Who a refusal names. */
  context: AskContext;
  /** Takes what the server saved, here and in the workspace store. */
  onSaved: (patch: FolderLinkPatch) => void;
  /** The link wasn't there any more (404): read it again, so the dialog shows it's gone. */
  onGone: () => void;
  /** A send found no project on the link (another tab took the last off): read it again. */
  onEmpty?: () => void;
}

/** What a setting or a send changes of the folder link. */
export type FolderLinkPatch = Partial<
  Pick<FolderShareLink, "clientName" | "passwordSetAt" | "invitedCount">
>;

const OK: Result = { ok: true, value: undefined };

/**
 * The folder link's settings (4b-4 PR 7): who it's for (`PATCH …/share-link/settings`) and its
 * password (`PUT …/share-link/password`, null removes it). Each resolves with the server's answer
 * as the project dialog's do; an empty error leaves the field's own "didn't save" line. Its
 * invitations (`POST …/share-link/invites`, PR 8) answer as the project dialog's, and a send that
 * went takes the link's new count.
 */
export function folderLinkSettings({ folderId, context, onSaved, onGone, onEmpty }: Options) {
  const path = `/folders/${encodeURIComponent(folderId)}/share-link`;

  const saveClientName = async (name: string): Promise<Result> => {
    const result = await requestDirect<{ clientName: string | null }>("PATCH", `${path}/settings`, {
      clientName: storedClientName(name),
    });
    if (result.ok) {
      onSaved({ clientName: result.value.clientName });
      return OK;
    }
    if (result.status === 404) onGone();
    const permission = notAllowedPermission(result.status, result.body);
    return { ok: false, error: permission ? notAllowedMessage(permission, context) : "" };
  };

  const savePassword = async (password: string | null): Promise<Result> => {
    const result = await requestDirect<SharePasswordState>("PUT", `${path}/password`, {
      password,
    });
    if (result.ok) {
      onSaved({ passwordSetAt: result.value.passwordSetAt });
      return OK;
    }
    if (result.status === 404) onGone();
    const error = passwordRefusal(result.status, password === null, result.body, context);
    return { ok: false, error };
  };

  const sendInvites = async (addresses: string[]): Promise<InviteResult> => {
    const answer = await requestDirect<InvitesSent>("POST", `${path}/invites`, { addresses });
    const refused = answer.ok ? null : notAllowedPermission(answer.status, answer.body);
    if (refused) {
      return { ok: false, reason: "not-allowed", message: notAllowedMessage(refused, context) };
    }
    if (!answer.ok && answer.error === "empty") {
      onEmpty?.();
      return { ok: false, reason: "empty", message: COPY.inviteEmpty };
    }
    const result = inviteResult(answer, Date.now());
    if (result.ok) onSaved({ invitedCount: result.invitedCount });
    else if (result.reason === "gone") onGone();
    return result;
  };

  return { saveClientName, savePassword, sendInvites };
}
