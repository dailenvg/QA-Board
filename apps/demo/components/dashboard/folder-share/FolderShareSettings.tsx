"use client";

import { useMediaQuery } from "@/lib/use-media-query";
import type { FolderShareLink } from "@/lib/workspace/types";
import { ShareClientNameField } from "../../viewer/ShareClientNameField";
import { SharePasswordControl } from "../../viewer/SharePasswordControl";
import { ShareStep } from "../../viewer/ShareStep";
import { ShareTabPanels, useShareTab } from "../../viewer/ShareTabPanels";
import { useClientNameField } from "../../viewer/use-client-name-field";
import { folderLinkSettings } from "./folder-link-settings";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import type { FolderShareController } from "./use-folder-share-dialog";

interface FolderShareSettingsProps {
  ctrl: FolderShareController;
  folderId: string;
  link: FolderShareLink;
}

/** Phones: Invite and Settings tabs, as the project's Share dialog. */
const PHONE = "(max-width: 39.999rem)";

/**
 * View 3's steps for a member who can manage links (U29, PR 7): 1, who's reviewing (the folder
 * link's client name, which its list, lock screen, preview and every project opened through it
 * show), and 2, its settings (its password, which guests enter before they see the list). On
 * phones, Invite and Settings tabs. There's no review window: each project keeps its own (D6).
 */
export function FolderShareSettings({ ctrl, folderId, link }: FolderShareSettingsProps) {
  const phone = useMediaQuery(PHONE);
  const { tab, choose } = useShareTab();
  const { saveClientName, savePassword } = folderLinkSettings({
    folderId,
    context: ctrl.askContext,
    onSaved: ctrl.patchLink,
    onGone: () => void ctrl.fetchLink(),
  });
  const clientName = useClientNameField({
    linkId: link.id,
    saved: link.clientName,
    onSave: saveClientName,
  });

  const who = (step: number | null) => (
    <ShareStep step={step} title={COPY.whoStep} testId="folder-share-who-step">
      <ShareClientNameField {...clientName.field} />
    </ShareStep>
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
