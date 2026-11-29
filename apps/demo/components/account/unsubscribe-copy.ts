/** Every line of the unsubscribe page (plan §6.8), in one place for review. */
export const UNSUBSCRIBE_COPY = {
  ask: {
    title: "Unsubscribe from client activity emails?",
    line: (workspace: string) =>
      `You'll stop getting emails about client comments, replies and sign-offs on ${workspace}. You can turn them back on in your account settings.`,
    button: "Unsubscribe",
    pending: "Unsubscribing…",
  },
  done: {
    title: "You're unsubscribed",
    line: (workspace: string) =>
      `Squint won't email you about client activity on ${workspace} any more.`,
    settings: "Email settings",
  },
  invalid: {
    title: "This link doesn't work",
    line: "It may have been cut short or changed. You can change your emails in your account settings.",
    settings: "Go to email settings",
  },
  failed: "You weren't unsubscribed. Check your connection and try again.",
} as const;
