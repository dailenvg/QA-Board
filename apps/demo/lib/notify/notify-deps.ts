import { resendKeyedBatchSender, type EmailEnv, type KeyedBatchSender } from "../email/resend";
import { dailyEmailCap, teamDailyEmailCap } from "./notify-enabled";

/** What the flush and the delivery work with, so tests can pass a fake sender. */
export interface NotifyDeps {
  /** EMAIL_FROM, AUTH_SECRET and the site's URL (`authOrigin`). */
  env: EmailEnv;
  send: KeyedBatchSender;
  /** Client activity emails a UTC day, batches and digests (`NOTIFY_DAILY_EMAIL_CAP`). */
  cap: number;
  /** Mention and assignment emails a UTC day (`NOTIFY_TEAM_DAILY_EMAIL_CAP`). */
  teamCap: number;
  /** The app's clock: only for when an email's screenshot URL expires. */
  now: () => number;
}

/** The real thing, from `env`: Resend, its caps, and `Date.now`. */
export function notifyDeps(env: EmailEnv = process.env): NotifyDeps {
  return {
    env,
    send: resendKeyedBatchSender(env),
    cap: dailyEmailCap(env),
    teamCap: teamDailyEmailCap(env),
    now: Date.now,
  };
}
