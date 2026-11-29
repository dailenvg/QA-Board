import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NotificationSettings } from "@/components/account/NotificationSettings";
import { NOTIFICATIONS_COPY } from "@/components/account/notifications-copy";
import { SettingsUnavailable } from "@/components/account/SettingsUnavailable";
import { loadNotificationsPage } from "@/lib/account/session-settings";

export const metadata: Metadata = { title: "Notifications" };

/** The signed-in member's own client activity emails in their workspace. None for the admin. */
export default async function NotificationsSettingsPage() {
  const page = await loadNotificationsPage();
  if (page.kind === "none") notFound();
  if (page.kind === "unavailable") return <SettingsUnavailable title={NOTIFICATIONS_COPY.title} />;
  return <NotificationSettings settings={page.settings} />;
}
