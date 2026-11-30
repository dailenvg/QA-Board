/**
 * When Vercel Cron runs the daily cleanup, as `vercel.json` sets it (a test
 * keeps them the same). Client-safe.
 */
export const CRON_SCHEDULE = "0 4 * * *";

/** When Vercel Cron runs the notify cron (client activity emails), as `vercel.json` sets it. */
export const NOTIFY_SCHEDULE = "*/5 * * * *";

/**
 * When Vercel Cron runs the daily digest, as `vercel.json` sets it: 7 am US
 * Eastern. Cron runs in UTC, so it fires at 11:00 (7 am EDT) and 12:00
 * (7 am EST). The other firing (6 am in winter, 8 am in summer) finds
 * nobody due (`digestCutoff`).
 */
export const DIGEST_SCHEDULE = "0 11,12 * * *";
