import { Resend } from "resend";
import { LoggableError } from "../auth/http";

/**
 * Sending email through Resend, for the account emails (password resets,
 * email changes). They go from `EMAIL_FROM` as it is, so their sender stays
 * Squint; a workspace's emails use `from-header.ts` instead.
 */

/** Reads RESEND_API_KEY and EMAIL_FROM. */
export type EmailEnv = Readonly<Record<string, string | undefined>>;

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /**
   * The From header, such as a workspace's (`from-header.ts`); `EMAIL_FROM`
   * as it is when left out.
   */
  from?: string;
  /** Extra headers, such as `List-Unsubscribe`; none when left out. */
  headers?: Record<string, string>;
}

export type SendEmail = (email: OutgoingEmail) => Promise<void>;

/** Several emails in one request; Resend sends all of them or none. */
export type SendEmails = (emails: readonly OutgoingEmail[]) => Promise<void>;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Resend's reason with links and addresses blanked, since it can quote the recipient. */
export function redactResendMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, "[link]")
    .replace(/\S+@\S+/g, "[address]")
    .slice(0, 200);
}

/** Resend refused to send: its error code and redacted reason, safe for the logs. */
export class EmailRefused extends LoggableError {
  override name = "EmailRefused";
  constructor(code: string, message: string) {
    super(`${code} ${redactResendMessage(message)}`);
  }
}

type Refusal = new (code: string, message: string) => EmailRefused;

/** Whether emails go out: `RESEND_API_KEY` and `EMAIL_FROM` are both set. */
export function emailConfigured(env: EmailEnv): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim());
}

/** Resend and the default From, or null without `RESEND_API_KEY` or `EMAIL_FROM`. */
function configured(env: EmailEnv): { resend: Resend; from: string } | null {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  return key && from ? { resend: new Resend(key), from } : null;
}

/** One email as Resend takes it, from `defaultFrom` unless it names its own. */
function payloadOf({ to, subject, text, html, from, headers }: OutgoingEmail, defaultFrom: string) {
  return { from: from ?? defaultFrom, to, subject, text, html, ...(headers ? { headers } : {}) };
}

function skipped(logName: string): Promise<void> {
  console.warn(`${logName} skipped (RESEND_API_KEY or EMAIL_FROM not set)`);
  return Promise.resolve();
}

/**
 * Sends through Resend from `EMAIL_FROM` (or the email's own `from`); a
 * refusal throws `Refused`. Without `RESEND_API_KEY` or `EMAIL_FROM` (local
 * development) it sends nothing and logs "`logName` skipped" (such as "squint
 * auth: reset email skipped"), never the address, link or token.
 */
export function resendSender(
  logName: string,
  Refused: Refusal,
  env: EmailEnv = process.env,
): SendEmail {
  const service = configured(env);
  if (!service) return () => skipped(logName);
  return async (email) => {
    const { error } = await service.resend.emails.send(payloadOf(email, service.from));
    if (error) throw new Refused(error.name, error.message);
  };
}

/**
 * Sends up to 100 emails in one Resend request (its batch API), so a burst
 * never meets Resend's per-second limit: all of them go, or a refusal throws
 * `Refused` and none do. Skips like `resendSender` without its variables.
 */
export function resendBatchSender(
  logName: string,
  Refused: Refusal,
  env: EmailEnv = process.env,
): SendEmails {
  const service = configured(env);
  if (!service) return () => skipped(logName);
  return async (emails) => {
    if (emails.length === 0) return;
    const { error } = await service.resend.batch.send(
      emails.map((email) => payloadOf(email, service.from)),
    );
    if (error) throw new Refused(error.name, error.message);
  };
}

/** How long a keyed batch waits for Resend before it counts as possibly sent. */
export const RESEND_TIMEOUT_MS = 30_000;

/**
 * What a keyed batch came to: sent; refused, with Resend's error name (it
 * answered, so it may say whether it processed the request); or unanswered,
 * when the request timed out or threw, so it may have been sent.
 */
export type BatchOutcome =
  | { kind: "sent" }
  | { kind: "refused"; name: string }
  | { kind: "unanswered"; reason: "timeout" | "thrown" };

/**
 * Sends up to 100 emails in one Resend request under `idempotencyKey`: the
 * same key with the same emails within Resend's 24 hours answers the first
 * request's result instead of sending again. Never throws.
 */
export type KeyedBatchSender = (
  emails: readonly OutgoingEmail[],
  options: { idempotencyKey: string },
) => Promise<BatchOutcome>;

/**
 * `KeyedBatchSender` through Resend's batch API, giving up after `timeoutMs`
 * (the SDK's abort signal). Without `RESEND_API_KEY` or `EMAIL_FROM` every
 * batch is refused as `missing_api_key`, never sent.
 */
export function resendKeyedBatchSender(
  env: EmailEnv = process.env,
  timeoutMs = RESEND_TIMEOUT_MS,
): KeyedBatchSender {
  const service = configured(env);
  return async (emails, { idempotencyKey }) => {
    if (!service) return { kind: "refused", name: "missing_api_key" };
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const { error } = await service.resend.batch.send(
        emails.map((email) => payloadOf(email, service.from)),
        { idempotencyKey, signal },
      );
      if (!error) return { kind: "sent" };
      // The SDK turns an aborted or failed fetch into an `application_error` of its own.
      return signal.aborted
        ? { kind: "unanswered", reason: "timeout" }
        : { kind: "refused", name: error.name };
    } catch {
      return { kind: "unanswered", reason: signal.aborted ? "timeout" : "thrown" };
    }
  };
}
