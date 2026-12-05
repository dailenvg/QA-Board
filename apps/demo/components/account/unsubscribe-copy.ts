import type { UnsubscribeKind } from "@/lib/notify/choices";

/**
 * Every line of the unsubscribe page (plan §6.8, 4b-4 §8.6), in one place for review. What it
 * asks and confirms names the emails its link stops, by the link's kind.
 */
export const UNSUBSCRIBE_COPY = {
  ask: {
    title: {
      guest_activity: "Unsubscribe from client activity emails?",
      team_activity: "Unsubscribe from mention and assignment emails?",
    } satisfies Record<UnsubscribeKind, string>,
    line: {
      guest_activity: (workspace: string) =>
        `You'll stop getting emails about client comments, replies and sign-offs on ${workspace}. You can turn them back on in your account settings.`,
      team_activity: (workspace: string) =>
        `You'll stop getting emails when someone on ${workspace} mentions you or assigns you a comment. You can turn them back on in your account settings.`,
    } satisfies Record<UnsubscribeKind, (workspace: string) => string>,
    button: "Unsubscribe",
    pending: "Unsubscribing…",
  },
  done: {
    title: "You're unsubscribed",
    line: {
      guest_activity: (workspace: string) =>
        `Squint won't email you about client activity on ${workspace} any more.`,
      team_activity: (workspace: string) =>
        `Squint won't email you about mentions and assignments on ${workspace} any more.`,
    } satisfies Record<UnsubscribeKind, (workspace: string) => string>,
    settings: "Email settings",
  },
  invalid: {
    title: "This link doesn't work",
    line: "It may have been cut short or changed. You can change your emails in your account settings.",
    settings: "Go to email settings",
  },
  failed: "You weren't unsubscribed. Check your connection and try again.",
} as const;
