import type { SettableChoice } from "@/lib/notify/choices";
import type { NotSending } from "@/lib/notify/notification-settings";

/** Every line Account → Notifications shows (plan §6.7), in one place for review. */

export const NOTIFICATIONS_COPY = {
  loading: "Loading your email settings…",
  title: "Client activity emails",
  description: (workspace: string, email: string) =>
    `Emails when clients comment, reply or finish a review on ${workspace}'s review links. They go to ${email}.`,
  roleDefault: "Owners start on As they come, and members start on Off.",
  legend: "Email me",
  saving: "Saving…",
  saved: "Saved",
  failed: "Your choice wasn't saved. Check your connection and try again.",
  notSending: {
    email: "Email isn't set up on this site, so these emails can't be sent yet.",
    site: "This copy of Squint doesn't send these emails. Only the live site does.",
  } satisfies Record<NotSending, string>,
} as const;

/** The choices in the order the page lists them, each with its title and one line. */
export const CHOICES: ReadonlyArray<{ value: SettableChoice; title: string; line: string }> = [
  {
    value: "immediate",
    title: "As they come",
    line: "The first one right away, then at most one email per project every 5 minutes.",
  },
  {
    value: "daily",
    title: "Daily digest",
    line: "One email a day at 7 AM US Eastern with everything from the last day.",
  },
  { value: "off", title: "Off", line: "No emails. Client activity still shows in Squint." },
];
