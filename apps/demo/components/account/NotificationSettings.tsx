"use client";

import { useId } from "react";
import { saveNotificationChoice } from "@/lib/account/notifications-client";
import type { NotificationSettings as Settings } from "@/lib/notify/notification-settings";
import { FormAlert } from "../auth/FormAlert";
import { NotificationChoices } from "./NotificationChoices";
import {
  CHOICES,
  NOTIFICATIONS_COPY as COPY,
  TEAM_CHOICES_COPY,
  TEAM_NOTIFICATIONS_COPY as TEAM_COPY,
} from "./notifications-copy";
import { SettingsCard } from "./SettingsCard";

interface NotificationSettingsProps {
  settings: Settings;
}

/**
 * The member's own emails for their workspace, one card per setting:
 * client activity emails, then mention and assignment emails, each as radio
 * cards that save on change. Where this copy never sends, one notice above
 * both says so, and every radio is described by it; where email isn't set
 * up, the choices are also locked.
 */
export function NotificationSettings({ settings }: NotificationSettingsProps) {
  const noticeId = useId();
  const guestTitleId = useId();
  const teamTitleId = useId();
  const notice = settings.notSending ? COPY.notSending[settings.notSending] : null;
  const locked = settings.notSending === "email";
  const shared = { locked, noticeId: notice ? noticeId : null };
  const { workspaceId } = settings;

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <div id={noticeId}>
          <FormAlert tone="note" message={notice} testId="notifications-not-sending" />
        </div>
      ) : null}
      <SettingsCard
        icon="mail"
        title={COPY.title}
        titleId={guestTitleId}
        description={
          <>
            <p>{COPY.description(settings.workspaceName, settings.email)}</p>
            <p className="mt-2">{COPY.roleDefault}</p>
          </>
        }
        testId="notification-settings"
      >
        <NotificationChoices
          name="guest-activity"
          choices={CHOICES}
          initial={settings.guestActivity}
          save={(choice) => saveNotificationChoice(workspaceId, "guestActivity", choice)}
          titleId={guestTitleId}
          {...shared}
        />
      </SettingsCard>
      <SettingsCard
        icon="at"
        title={TEAM_COPY.title}
        titleId={teamTitleId}
        description={
          <>
            <p>{TEAM_COPY.description(settings.workspaceName, settings.email)}</p>
            <p className="mt-2">{TEAM_COPY.roleDefault}</p>
          </>
        }
        testId="team-notification-settings"
      >
        <NotificationChoices
          name="team-activity"
          choices={TEAM_CHOICES_COPY}
          initial={settings.teamActivity}
          save={(choice) => saveNotificationChoice(workspaceId, "teamActivity", choice)}
          titleId={teamTitleId}
          {...shared}
        />
      </SettingsCard>
    </div>
  );
}
