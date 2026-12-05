import {
  SETTABLE_CHOICES,
  TEAM_CHOICES,
  UNSUBSCRIBE_KINDS,
  type SettableChoice,
  type TeamChoice,
  type UnsubscribeKind,
} from "../notify/choices";
import { UNSUBSCRIBE_API } from "../routes";

/**
 * The browser side of email settings: Account → Notifications saving one of
 * the member's own settings, and the unsubscribe page's button. Never
 * throws: a network failure is an outcome too.
 */

/** Each setting Account → Notifications saves, by its field, and what it holds. */
export interface NotificationChoices {
  guestActivity: SettableChoice;
  teamActivity: TeamChoice;
}

export type NotificationField = keyof NotificationChoices;

const ALLOWED: { readonly [F in NotificationField]: readonly NotificationChoices[F][] } = {
  guestActivity: SETTABLE_CHOICES,
  teamActivity: TEAM_CHOICES,
};

export type SaveChoiceOutcome<F extends NotificationField> =
  { ok: true; value: NotificationChoices[F] } | { ok: false };

function isChoice<F extends NotificationField>(
  field: F,
  value: unknown,
): value is NotificationChoices[F] {
  return ALLOWED[field].some((choice) => choice === value);
}

/** Saves `choice` as the signed-in member's `field` in `workspaceId`; answers what's saved now. */
export async function saveNotificationChoice<F extends NotificationField>(
  workspaceId: string,
  field: F,
  choice: NotificationChoices[F],
): Promise<SaveChoiceOutcome<F>> {
  try {
    const response = await fetch(`/api/w/${encodeURIComponent(workspaceId)}/notifications`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [field]: choice }),
    });
    if (!response.ok) return { ok: false };
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const saved = body?.[field];
    return isChoice(field, saved) ? { ok: true, value: saved } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export type UnsubscribeOutcome =
  | { kind: "done"; workspaceName: string; emails: UnsubscribeKind }
  /** The link doesn't verify, or its workspace is gone. */
  | { kind: "invalid" }
  /** Offline, limited, or Squint failed: the button can try again. */
  | { kind: "failed" };

const isUnsubscribeKind = (value: unknown): value is UnsubscribeKind =>
  UNSUBSCRIBE_KINDS.some((kind) => kind === value);

/** The unsubscribe page's button: turns off the emails `token` names (no session needed). */
export async function unsubscribeByToken(token: string): Promise<UnsubscribeOutcome> {
  try {
    const response = await fetch(UNSUBSCRIBE_API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (response.status === 404) return { kind: "invalid" };
    if (!response.ok) return { kind: "failed" };
    const body = (await response.json().catch(() => null)) as {
      workspaceName?: unknown;
      kind?: unknown;
    } | null;
    return typeof body?.workspaceName === "string" && isUnsubscribeKind(body.kind)
      ? { kind: "done", workspaceName: body.workspaceName, emails: body.kind }
      : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
