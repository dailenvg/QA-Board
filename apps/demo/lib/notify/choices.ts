/**
 * The email choices a member can pick, safe for the browser. Client
 * activity emails: Off, As they come and the daily digest, every value 060
 * stores. Mention and assignment emails (064, D31): Off and As they come.
 */
export const SETTABLE_CHOICES = ["off", "immediate", "daily"] as const;

export type SettableChoice = (typeof SETTABLE_CHOICES)[number];

export const TEAM_CHOICES = ["off", "immediate"] as const;

export type TeamChoice = (typeof TEAM_CHOICES)[number];

/**
 * The setting an unsubscribe link turns off (D35): client activity emails,
 * or mention and assignment emails.
 */
export const UNSUBSCRIBE_KINDS = ["guest_activity", "team_activity"] as const;

export type UnsubscribeKind = (typeof UNSUBSCRIBE_KINDS)[number];
