/**
 * The client activity email choices a member can pick today, safe for the
 * browser. `daily` is stored too (060) but offered only once the daily
 * digest ships (PR 7).
 */
export const SETTABLE_CHOICES = ["off", "immediate"] as const;

export type SettableChoice = (typeof SETTABLE_CHOICES)[number];
