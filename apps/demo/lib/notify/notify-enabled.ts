import { emailConfigured, type EmailEnv } from "../email/resend";

/**
 * Whether this deployment may send client activity emails at all:
 * production, or an explicit local opt-in that only counts off Vercel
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
 * Whether client activity emails run at all: the one gate of the whole
 * pipeline (enqueue, the flush after a guest's write, the notify cron).
 * Resend set up, on a site that sends (`notifySite`), unless `NOTIFY_EMAILS`
 * turns the emergency switch off (`SWITCHED_OFF`).
 */
export function notifyEnabled(env: EmailEnv = process.env): boolean {
  const switchedOff = SWITCHED_OFF.has(env.NOTIFY_EMAILS?.trim().toLowerCase() ?? "");
  return !switchedOff && emailConfigured(env) && notifySite(env);
}

/** Notification emails a day (UTC) when `NOTIFY_DAILY_EMAIL_CAP` isn't set, digests included. */
export const DEFAULT_DAILY_EMAIL_CAP = 40;

/** `NOTIFY_DAILY_EMAIL_CAP` as a whole number of at least 1, else the default. */
export function dailyEmailCap(env: EmailEnv = process.env): number {
  const value = Number(env.NOTIFY_DAILY_EMAIL_CAP?.trim());
  return Number.isInteger(value) && value >= 1 ? value : DEFAULT_DAILY_EMAIL_CAP;
}
