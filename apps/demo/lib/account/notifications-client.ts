import type { SettableChoice } from "../notify/choices";
import type { GuestActivity } from "../notify/settings";

/**
 * The browser side of Account → Notifications: saving the member's own
 * choice. Never throws: a network failure is an outcome too.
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
