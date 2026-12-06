"use client";

import { storedClientName } from "@/lib/share/client-name";
import { inviteMessage, type FolderInviteDetails } from "@/lib/share/invite-copy";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import type { FolderShareLink } from "@/lib/workspace/types";
import { ShareInviteStep, type CannotSend } from "../../viewer/ShareInviteStep";
import { SharePasswordControl } from "../../viewer/SharePasswordControl";
import { ShareStep } from "../../viewer/ShareStep";
import { ShareTabPanels, useShareTab } from "../../viewer/ShareTabPanels";
import { useClientNameField } from "../../viewer/use-client-name-field";
import { folderLinkSettings } from "./folder-link-settings";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { noneTakesComments, onLinkCount } from "./folder-share-entries";
import type { FolderShareController } from "./use-folder-share-dialog";

interface FolderShareSettingsProps {
  ctrl: FolderShareController;
  folderId: string;
  /** The folder's name as it is now, as the invitation names it (D17). */
  folderName: string;
  link: FolderShareLink;
  /** The link's address (`/s/<token>`), as the field above shows it. */
  url: string;
  /** How many projects in the folder aren't on the link yet ("Not on the link yet"). */
  waiting: number;
}

/** Phones: Invite and Settings tabs, as the project's Share dialog. */
const PHONE = "(max-width: 39.999rem)";

/**
 * Why an empty link can't be sent: with Add (as "Not on the link yet" has it) while projects wait
 * to go on it, else that the folder has none.
 */
function emptyLink(waiting: number, openAdd: () => void): CannotSend {
  return waiting > 0
    ? {
        message: COPY.inviteEmpty,
        action: { label: COPY.addAside, icon: "plus", onClick: openAdd },
      }
    : { message: COPY.inviteEmptyFolder };
}

/**
 * View 3's steps for a member who can manage links (U29, PR 7, PR 8): 1, who's reviewing (the
 * folder link's client name, which its list, lock screen, preview and every project opened
 * through it show, then the project dialog's invite step with the folder's words), and 2, its
 * settings (its password, which guests enter before they see the list). On phones, Invite and
 * Settings tabs. There's no review window: each project keeps its own (D6), so no project's
 * closure blocks a send, and a notice says when none on the link takes comments. Only an empty
 * link stops Send, with Add while projects wait to go on it. Its reason isn't an alert, as the
 * notice isn't: both are read with Send.
 */
export function FolderShareSettings({
  ctrl,
  folderId,
  folderName,
  link,
  url,
  waiting,
}: FolderShareSettingsProps) {
  const phone = useMediaQuery(PHONE);
  const now = useNow();
  const { tab, choose } = useShareTab();
  const { saveClientName, savePassword } = folderLinkSettings({
    folderId,
    context: ctrl.askContext,
    onSaved: ctrl.patchLink,
    onGone: () => void ctrl.linkGone("setting"),
  });
  const clientName = useClientNameField({
    linkId: link.id,
    saved: link.clientName,
    onSave: saveClientName,
  });

  const projects = onLinkCount(ctrl.listed);
  const details: FolderInviteDetails = {
    company: ctrl.company,
    folder: folderName,
    projects,
    client: storedClientName(clientName.value),
    link: url,
    hasPassword: link.passwordSetAt !== null,
  };

  const who = (step: number | null) => (
    <ShareInviteStep
      step={step}
      clientName={clientName.field}
      invites={ctrl.invites}
      blocked={null}
      cannotSend={projects === 0 ? emptyLink(waiting, () => void ctrl.openAdd()) : null}
      quietBlockers
      notice={noneTakesComments(ctrl.listed, now) ? COPY.inviteNoComments : null}
      sent={{ message: ctrl.invites.sent, onType: ctrl.invites.clearSent }}
      message={inviteMessage(details)}
      url={url}
      invitedCount={link.invitedCount}
    />
  );
  const settings = (step: number | null) => (
    <ShareStep step={step} title={COPY.settingsStep} testId="folder-share-settings-step">
      <SharePasswordControl
        passwordSetAt={link.passwordSetAt ?? undefined}
        onChange={savePassword}
        disabled={ctrl.revoking}
        onSummary={COPY.passwordOn}
      />
    </ShareStep>
  );

  return phone ? (
    <ShareTabPanels tab={tab} onChange={choose} invite={who(null)} settings={settings(null)} />
  ) : (
    <div className="flex flex-col gap-4">
      {who(1)}
      {settings(2)}
    </div>
  );
}
