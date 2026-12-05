import { emailConfigured, type EmailEnv } from "../email/resend";

/**
 * Whether this deployment may send client activity, mention and assignment
 * emails at all: production, or an explicit local opt-in that only counts off Vercel
 * (`NOTIFY_LOCAL_SEND=1` with no `VERCEL_ENV`). An allowlist, since previews,
 * development and a plain `.env.local` reach databases holding real
 * members' addresses.
 */
export function notifySite(env: EmailEnv = process.env): boolean {
  return env.VERCEL_ENV === "production" || (env.NOTIFY_LOCAL_SEND === "1" && !env.VERCEL_ENV);
}

/**
 * What turns the emergency switch off: `NOTIFY_EMAILS` set to any of these,
 * in any case, spaces around it ignored, so a hurried edit still counts.
 * Anything else (unset, empty, `on`) leaves emails on.
 */
const SWITCHED_OFF: ReadonlySet<string> = new Set(["off", "false", "0", "no"]);

/**
 * Whether client activity, mention and assignment emails run at all: the one
 * gate of the whole pipeline (enqueue, the flush after a guest's or a member's
 * write, the notify cron).
 * Resend set up, on a site that sends (`notifySite`), unless `NOTIFY_EMAILS`
 * turns the emergency switch off (`SWITCHED_OFF`).
 */
export function notifyEnabled(env: EmailEnv = process.env): boolean {
  const switchedOff = SWITCHED_OFF.has(env.NOTIFY_EMAILS?.trim().toLowerCase() ?? "");
  return !switchedOff && emailConfigured(env) && notifySite(env);
}

/** Client activity emails a day (UTC) when `NOTIFY_DAILY_EMAIL_CAP` isn't set, digests included. */
export const DEFAULT_DAILY_EMAIL_CAP = 40;

/** Mention and assignment emails a day (UTC) when `NOTIFY_TEAM_DAILY_EMAIL_CAP` isn't set. */
export const DEFAULT_TEAM_DAILY_EMAIL_CAP = 20;

/** `value` as a whole number of at least 1, else `fallback`. */
function capFrom(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim());
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

/** `NOTIFY_DAILY_EMAIL_CAP` (batches and digests) as a whole number of at least 1, else the default. */
export function dailyEmailCap(env: EmailEnv = process.env): number {
  return capFrom(env.NOTIFY_DAILY_EMAIL_CAP, DEFAULT_DAILY_EMAIL_CAP);
}

/** `NOTIFY_TEAM_DAILY_EMAIL_CAP` (team emails) as a whole number of at least 1, else the default. */
export function teamDailyEmailCap(env: EmailEnv = process.env): number {
  return capFrom(env.NOTIFY_TEAM_DAILY_EMAIL_CAP, DEFAULT_TEAM_DAILY_EMAIL_CAP);
}
