import { NOTIFICATIONS_COPY } from "./notifications-copy";
import { SettingsCardSkeleton } from "./SettingsCardSkeleton";

/** Account → Notifications while it loads: its one card, with the legend and two choices. */
export function NotificationSettingsSkeleton() {
  return (
    <div role="status" aria-busy="true" data-testid="notification-settings-skeleton">
      <span className="sr-only">{NOTIFICATIONS_COPY.loading}</span>
      <SettingsCardSkeleton rows={3} />
    </div>
  );
}
