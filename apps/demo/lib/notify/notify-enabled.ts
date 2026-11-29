import { emailConfigured, type EmailEnv } from "../email/resend";

/**
 * Whether client activity emails run at all: the one gate of the whole
 * pipeline (enqueue, the flush after a guest's write, the notify cron). It
 * needs the `NOTIFY_EMAILS=on` flag (until the settings page ships), Resend
 * set up, and production, or an explicit local opt-in that only counts off
 * Vercel (`NOTIFY_LOCAL_SEND=1` with no `VERCEL_ENV`): an allowlist, since
 * previews, development and a plain `.env.local` reach databases holding
 * real members' addresses.
 */
export function notifyEnabled(env: EmailEnv = process.env): boolean {
  return (
    env.NOTIFY_EMAILS === "on" &&
    emailConfigured(env) &&
    (env.VERCEL_ENV === "production" || (env.NOTIFY_LOCAL_SEND === "1" && !env.VERCEL_ENV))
  );
}

/** Notification emails a day (UTC) when `NOTIFY_DAILY_EMAIL_CAP` isn't set, digests included. */
export const DEFAULT_DAILY_EMAIL_CAP = 40;

/** `NOTIFY_DAILY_EMAIL_CAP` as a whole number of at least 1, else the default. */
export function dailyEmailCap(env: EmailEnv = process.env): number {
  const value = Number(env.NOTIFY_DAILY_EMAIL_CAP?.trim());
  return Number.isInteger(value) && value >= 1 ? value : DEFAULT_DAILY_EMAIL_CAP;
}
