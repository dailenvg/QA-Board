import { SHARE_LIMITS } from "../share/limits";
import type { ClientView, FolderClientView, LockedShare } from "../share/types";
import { clientApi, type ApiResult } from "./api";

/**
 * A guest unlocking a password-protected review link or folder link, in the
 * browser: the post, what each answer means, and what the password screen
 * says about it. The password is only ever in the request's body: never kept,
 * logged or put in an address.
 */

/** The password limit's window, for a 429 that somehow says nothing of when to try again. */
const DEFAULT_RETRY_SECONDS = 15 * 60;

export type UnlockFailure =
  /** 401 `wrong-password`: counted against the limit. */
  | { ok: false; reason: "wrong-password" }
  /** 429: no more tries from this address for `retryAfterSeconds`, even with the right password. */
  | { ok: false; reason: "rate-limited"; retryAfterSeconds: number }
  /** 400: refused before it was checked (empty, or longer than any link's password). */
  | { ok: false; reason: "invalid" }
  /** 404: the link was revoked, expired or never existed. */
  | { ok: false; reason: "gone" }
  /** Unlocked, but the review still asks for the pass: this browser didn't keep its cookie. */
  | { ok: false; reason: "no-pass" }
  /** No answer, a server error, or a refusal the form can't help with. */
  | { ok: false; reason: "failed" };

export type UnlockOutcome =
  | { ok: true; view: ClientView }
  /** The folder link's password was right; the project's own is asked for next (D8). */
  | { ok: true; locked: LockedShare }
  | UnlockFailure;

/** A folder link's own token unlocked: its list, read with the pass. */
export type FolderUnlockOutcome = { ok: true; view: FolderClientView } | UnlockFailure;

/** A guest route's answer that the link is paused: its workspace is suspended for now. */
export function isPaused(result: ApiResult<unknown>): boolean {
  return !result.ok && result.status === 404 && result.error === "paused";
}

/** A guest route's answer that the link now needs its password: the guest pass is missing or void. */
export function isPasswordRequired(result: ApiResult<unknown>): boolean {
  return !result.ok && result.status === 401 && result.error === "password-required";
}

function bodyRetrySeconds(body: unknown): number | null {
  if (typeof body !== "object" || body === null || !("retryAfterSeconds" in body)) return null;
  const seconds = Number(body.retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/**
 * How long a 429 asks to wait, in whole seconds: `Retry-After` (seconds, or
 * an HTTP date), else the body's `retryAfterSeconds`, else the limit's window.
 */
export function retryAfterSeconds(header: string | null, body: unknown, now: number): number {
  const value = header?.trim() ?? "";
  if (/^\d+$/.test(value)) return Math.max(1, Number(value));
  const date = value ? Date.parse(value) : Number.NaN;
  if (Number.isFinite(date)) return Math.max(1, Math.ceil((date - now) / 1000));
  return Math.ceil(bodyRetrySeconds(body) ?? DEFAULT_RETRY_SECONDS);
}

/** What was read with the pass the unlock just set: the review, or a folder link's list. */
function opened<T>(read: ApiResult<T>): { ok: true; view: T } | UnlockFailure {
  if (read.ok) return { ok: true, view: read.value };
  if (read.status === 404) return { ok: false, reason: "gone" };
  if (isPasswordRequired(read)) return { ok: false, reason: "no-pass" };
  return { ok: false, reason: "failed" };
}

function failureOf(response: Response, body: unknown): UnlockFailure {
  switch (response.status) {
    case 401:
      return { ok: false, reason: "wrong-password" };
    case 429: {
      const seconds = retryAfterSeconds(response.headers.get("retry-after"), body, Date.now());
      return { ok: false, reason: "rate-limited", retryAfterSeconds: seconds };
    }
    case 400:
    case 413:
      return { ok: false, reason: "invalid" };
    case 404:
      return { ok: false, reason: "gone" };
    default:
      return { ok: false, reason: "failed" };
  }
}

/** The project's own lock an unlock answered with, after a folder link's password; else null. */
function nextLockOf(body: unknown): LockedShare | null {
  if (typeof body !== "object" || body === null || !("locked" in body)) return null;
  const { locked } = body;
  if (typeof locked !== "object" || locked === null || !("projectName" in locked)) return null;
  return locked as LockedShare;
}

/**
 * Tries `password` on the link: the lock still to come when it's right (a
 * project's own, after its folder link's), or why not. Must be a `fetch()`:
 * the page sends no referrer, so a plain form post would carry `Origin: null`
 * and be refused. Never throws.
 */
async function postUnlock(
  token: string,
  password: string,
): Promise<{ ok: true; locked: LockedShare | null } | UnlockFailure> {
  let response: Response;
  try {
    response = await fetch(`/api/s/${encodeURIComponent(token)}/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
  const body: unknown = await response.json().catch(() => null);
  return response.ok ? { ok: true, locked: nextLockOf(body) } : failureOf(response, body);
}

/**
 * Tries `password` on a review link, or a project's on a folder link, and,
 * when it's right, reads the review with the guest pass that came back; on a
 * project's token behind its folder link's password, the project's own lock
 * when that still stands (D8). Never throws.
 */
export async function unlockLink(token: string, password: string): Promise<UnlockOutcome> {
  const posted = await postUnlock(token, password);
  if (!posted.ok) return posted;
  if (posted.locked) return { ok: true, locked: posted.locked };
  return opened(await clientApi(token).view());
}

/**
 * The lock a review that asked for its password again goes back to (B3): the folder link's while
 * its pass is what's missing on a project opened through it, else the project's own. `fallback`,
 * the review's own names, when the server can't say, or no longer asks for a password. Never
 * throws.
 */
export async function standingLockOf(token: string, fallback: LockedShare): Promise<LockedShare> {
  const read = await clientApi(token).lock();
  return (read.ok && read.value.locked) || fallback;
}

/**
 * Tries `password` on a folder link's own token and, when it's right, reads
 * its list with the pass that came back. Never throws.
 */
export async function unlockFolder(token: string, password: string): Promise<FolderUnlockOutcome> {
  const posted = await postUnlock(token, password);
  if (!posted.ok) return posted;
  return opened(await clientApi(token).folder());
}

/** The password field's own check, before anything is sent. */
export function unlockPasswordError(value: string): string | null {
  if (!value) return "Enter the password.";
  if (value.length > SHARE_LIMITS.password.max) {
    return `This link's password is at most ${SHARE_LIMITS.password.max} characters.`;
  }
  return null;
}

/** What the 429 says while it lasts: the wait in whole minutes, rounded up. */
export function retryMessage(secondsLeft: number): string {
  const minutes = Math.max(1, Math.ceil(secondsLeft / 60));
  return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** Seconds left until `retryAt` (epoch ms), in whole seconds; 0 once it has passed or without one. */
export function secondsUntil(retryAt: number | null, now: number): number {
  return retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export interface UnlockFeedback {
  /** Under the field, with it: a wrong or refused password. */
  fieldError: string | null;
  /** Above the button: what the field can't fix (no connection, no cookie). */
  formError: string | null;
  /** Until when submitting stays off (epoch ms), after a 429. */
  retryAt: number | null;
  /** Empty the field and put the cursor back in it. */
  clearField: boolean;
}

const NO_FEEDBACK: UnlockFeedback = {
  fieldError: null,
  formError: null,
  retryAt: null,
  clearField: false,
};

/** Words for the failures the password screen shows (a gone link replaces the screen instead). */
export const UNLOCK_MESSAGES = {
  wrongPassword:
    "That password isn't right. Check it with whoever shared the link, then try again.",
  invalid: `Enter the password, up to ${SHARE_LIMITS.password.max} characters.`,
  noPass:
    "Your browser didn't keep the pass this link needs. Allow cookies for this site, then try again.",
  failed: "Couldn't open the review. Check your connection and try again.",
} as const;

/** What the password screen shows after a failed try, at `now` (epoch ms). */
export function unlockFeedback(failure: UnlockFailure, now: number): UnlockFeedback {
  switch (failure.reason) {
    case "wrong-password":
      return { ...NO_FEEDBACK, fieldError: UNLOCK_MESSAGES.wrongPassword, clearField: true };
    case "rate-limited":
      return { ...NO_FEEDBACK, retryAt: now + failure.retryAfterSeconds * 1000 };
    case "invalid":
      return { ...NO_FEEDBACK, fieldError: UNLOCK_MESSAGES.invalid };
    case "no-pass":
      return { ...NO_FEEDBACK, formError: UNLOCK_MESSAGES.noPass };
    case "gone":
    case "failed":
      return { ...NO_FEEDBACK, formError: UNLOCK_MESSAGES.failed };
  }
}
