import { CHOICES, NOTIFICATIONS_COPY, TEAM_CHOICES_COPY } from "./notifications-copy";
import { SettingsCardSkeleton } from "./SettingsCardSkeleton";

/**
 * Account → Notifications while it loads: one placeholder per card in the
 * loaded card's shape (a three-line description, the legend, a radio card per
 * choice), so nothing jumps when the choices arrive.
 */
export function NotificationSettingsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex flex-col gap-4"
      data-testid="notification-settings-skeleton"
    >
      <span className="sr-only">{NOTIFICATIONS_COPY.loading}</span>
      <SettingsCardSkeleton rows={CHOICES.length} variant="choice" descriptionLines={3} />
      <SettingsCardSkeleton rows={TEAM_CHOICES_COPY.length} variant="choice" descriptionLines={3} />
    </div>
  );
}
