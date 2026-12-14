import { clickUpApiUrl } from "../integrations/clickup/config";
import { liveDomain, projectAuthKey } from "../live/live-config";

/**
 * Which of the services Squint reads from its environment are set up here,
 * for the System page: a yes or no each, never a value, its length, a prefix
 * or a hash. The project auth key and the live domain also say when they're
 * set in a form Squint can't use, so the admin knows to replace them. Server
 * code only (the admin pages read it).
 */

export const SERVICE_IDS = [
  "database",
  "blob",
  "resendKey",
  "emailFrom",
  "authSecret",
  "projectAuthKey",
  "liveDomain",
  "cronSecret",
  "authUrl",
  "clickUp",
  "captureService",
  "pinpointGitHub",
  "pinpointReviewToken",
] as const;

export type ServiceId = (typeof SERVICE_IDS)[number];

export interface ServiceStatus {
  id: ServiceId;
  configured: boolean;
  /** Squint works without it (something else stands in), so not configured is no fault. */
  optional: boolean;
  /** Set, but not in the form Squint needs, so it's not configured (`CHECKED_FORMAT`). */
  wrongFormat: boolean;
}

type Env = Readonly<Record<string, string | undefined>>;

const isSet = (env: Env, name: string) => Boolean(env[name]?.trim());

/**
 * The services whose value Squint checks, not only that it's set, by the
 * variable each reads: set but refused is a wrong format, not a missing one.
 */
const CHECKED_FORMAT: Partial<Record<ServiceId, string>> = {
  projectAuthKey: "PROJECT_AUTH_KEY",
  liveDomain: "SQUINT_LIVE_DOMAIN",
};

/** Whether `id`'s variable is set, yet the service isn't configured from it. */
function isWrongFormat(env: Env, id: ServiceId, configured: boolean): boolean {
  const name = CHECKED_FORMAT[id];
  return name !== undefined && !configured && isSet(env, name);
}

/** Whether each service is configured, and whether it's optional. */
export function serviceStatuses(env: Env = process.env): ServiceStatus[] {
  const configured: Record<ServiceId, boolean> = {
    database: isSet(env, "DATABASE_URL"),
    blob: isSet(env, "BLOB_READ_WRITE_TOKEN"),
    resendKey: isSet(env, "RESEND_API_KEY"),
    emailFrom: isSet(env, "EMAIL_FROM"),
    // Not BETTER_AUTH_SECRET: that one signs sessions only, and what this row seals needs AUTH_SECRET.
    authSecret: isSet(env, "AUTH_SECRET"),
    projectAuthKey: projectAuthKey(env) !== null,
    liveDomain: liveDomain(env) !== null,
    cronSecret: isSet(env, "CRON_SECRET"),
    // `authOrigin` reads either.
    authUrl: isSet(env, "BETTER_AUTH_URL") || isSet(env, "AUTH_URL"),
    clickUp: clickUpApiUrl(env) !== null,
    captureService: isSet(env, "SQUINT_CAPTURE_URL"),
    pinpointGitHub: isSet(env, "GITHUB_TOKEN") && isSet(env, "GITHUB_REPO"),
    pinpointReviewToken: isSet(env, "PINPOINT_REVIEW_TOKEN"),
  };
  const optional = new Set<ServiceId>([
    "projectAuthKey",
    "liveDomain",
    "authUrl",
    "captureService",
    "pinpointGitHub",
    "pinpointReviewToken",
  ]);
  return SERVICE_IDS.map((id) => ({
    id,
    configured: configured[id],
    optional: optional.has(id),
    wrongFormat: isWrongFormat(env, id, configured[id]),
  }));
}
