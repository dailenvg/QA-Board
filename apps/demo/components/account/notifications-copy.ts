import type { SettableChoice, TeamChoice } from "@/lib/notify/choices";
import type { NotSending } from "@/lib/notify/notification-settings";

/**
 * Every line Account → Notifications shows (plan §6.7, 4b-4 §8.6), in one place for review. The
 * status, error, loading and notices are shared by both cards.
 */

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

/** The second card: mention and assignment emails (4b-4 §8.6, W9). */
export const TEAM_NOTIFICATIONS_COPY = {
  title: "Mention and assignment emails",
  description: (workspace: string, email: string) =>
    `Emails when someone on ${workspace} mentions you or assigns you a comment. They go to ${email}.`,
  roleDefault: "Everyone starts on As they come.",
} as const;

/** The second card's choices, in the shipped cards' order (W23). */
export const TEAM_CHOICES_COPY: ReadonlyArray<{ value: TeamChoice; title: string; line: string }> =
  [
    {
      value: "immediate",
      title: "As they come",
      line: "The first one right away, then at most one email every 5 minutes.",
    },
    {
      value: "off",
      title: "Off",
      line: "No emails. Mentions and assignments still show in Squint.",
    },
  ];
