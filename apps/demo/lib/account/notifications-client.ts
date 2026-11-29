import type { SettableChoice } from "../notify/choices";
import type { GuestActivity } from "../notify/settings";
import { UNSUBSCRIBE_API } from "../routes";

/**
 * The browser side of client activity email settings: Account →
 * Notifications saving the member's own choice, and the unsubscribe page's
 * button. Never throws: a network failure is an outcome too.
 */

export type SaveChoiceOutcome = { ok: true; guestActivity: GuestActivity } | { ok: false };

/** Saves `choice` as the signed-in member's client activity emails in `workspaceId`. */
export async function saveNotificationChoice(
  workspaceId: string,
  choice: SettableChoice,
): Promise<SaveChoiceOutcome> {
  try {
    const response = await fetch(`/api/w/${encodeURIComponent(workspaceId)}/notifications`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ guestActivity: choice }),
    });
    if (!response.ok) return { ok: false };
    const body = (await response.json().catch(() => null)) as {
      guestActivity?: GuestActivity;
    } | null;
    return typeof body?.guestActivity === "string"
      ? { ok: true, guestActivity: body.guestActivity }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

export type UnsubscribeOutcome =
  | { kind: "done"; workspaceName: string }
  /** The link doesn't verify, or its workspace is gone. */
  | { kind: "invalid" }
  /** Offline, limited, or Squint failed: the button can try again. */
  | { kind: "failed" };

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
    const body = (await response.json().catch(() => null)) as { workspaceName?: unknown } | null;
    return typeof body?.workspaceName === "string"
      ? { kind: "done", workspaceName: body.workspaceName }
      : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
