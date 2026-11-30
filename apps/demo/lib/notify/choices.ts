/**
 * The client activity email choices a member can pick, safe for the
 * browser: Off, As they come and the daily digest, every value 060 stores.
 */
export const SETTABLE_CHOICES = ["off", "immediate", "daily"] as const;

export type SettableChoice = (typeof SETTABLE_CHOICES)[number];
