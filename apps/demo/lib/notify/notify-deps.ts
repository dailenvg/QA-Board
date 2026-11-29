import { resendKeyedBatchSender, type EmailEnv, type KeyedBatchSender } from "../email/resend";
import { dailyEmailCap } from "./notify-enabled";

/** What the flush and the delivery work with, so tests can pass a fake sender. */
export interface NotifyDeps {
  /** EMAIL_FROM, AUTH_SECRET and the site's URL (`authOrigin`). */
  env: EmailEnv;
  send: KeyedBatchSender;
  /** Notification emails a UTC day (`NOTIFY_DAILY_EMAIL_CAP`). */
  cap: number;
  /** The app's clock: only for when an email's screenshot URL expires. */
  now: () => number;
}

/** The real thing, from `env`: Resend, its cap, and `Date.now`. */
export function notifyDeps(env: EmailEnv = process.env): NotifyDeps {
  return { env, send: resendKeyedBatchSender(env), cap: dailyEmailCap(env), now: Date.now };
}
