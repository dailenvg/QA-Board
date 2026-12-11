import type { ClientSignOff } from "../share/types";
import { clientApi } from "./api";
import type { ClientStore } from "./client-store";
import { isPasswordRequired, isPaused } from "./unlock";

/** What came of a guest's Finish, as the dialog shows it. */
export type FinishOutcome =
  /** Finished (or a retry found the first try got through): the page now says "You finished". */
  | { kind: "finished" }
  /** Someone finished first: the page shows theirs, and a toast names them. */
  | { kind: "taken"; name: string | null }
  /** Not finished: why, in the dialog, which can try again with the same press. */
  | { kind: "failed"; message: string }
  /** The link needs its password again, or stopped working: the page takes over. */
  | { kind: "left" };

const OFFLINE =
  "Squint couldn't reach the server, so the review isn't finished yet. Check your connection and try again.";
const FAILED = "The review isn't finished yet. Try again in a moment.";
const TOO_MANY = "Too many tries in a short time. Wait a minute, then try again.";

/**
 * A new id for one press of Finish: a version 4 uuid, as the server takes
 * it, from `randomUUID` where the browser has it, else from random bytes.
 */
export function newSignOffId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A 409's open sign-off, when the server sent one. */
function takenBy(body: unknown): ClientSignOff | null {
  if (typeof body !== "object" || body === null || !("signOff" in body)) return null;
  const { signOff } = body;
  return typeof signOff === "object" && signOff !== null && "name" in signOff
    ? (signOff as ClientSignOff)
    : null;
}

/**
 * Finishes the review on the link `token` (client sign-off) as `name`, with
 * an optional note, under `id`: new for each press of Finish, the same for a
 * retry of that press, so a first try that got through answers 200 rather
 * than closing the link twice. The store learns the outcome first.
 */
export async function finishReview(
  token: string,
  store: ClientStore,
  input: { id: string; name: string; note: string },
): Promise<FinishOutcome> {
  const note = input.note.trim();
  const result = await clientApi(token).signOff({
    id: input.id,
    name: input.name.trim(),
    ...(note ? { note } : {}),
  });
  if (result.ok) {
    store.finishReview(result.value);
    return { kind: "finished" };
  }
  if (result.status === 409) {
    const current = takenBy(result.body);
    if (current) store.showSignOff(current);
    else {
      // The id was refused, not the review (a reopened sign-off's): read who finished, if anyone.
      const read = store.beginViewRead();
      const view = await clientApi(token).view();
      if (view.ok) store.setView(view.value, read);
    }
    return { kind: "taken", name: store.getSnapshot().view.signOff?.name ?? null };
  }
  if (isPasswordRequired(result)) {
    store.markLocked();
    return { kind: "left" };
  }
  if (result.status === 404) {
    store.markGone(isPaused(result));
    return { kind: "left" };
  }
  if (result.status === 429) return { kind: "failed", message: TOO_MANY };
  return { kind: "failed", message: result.status === 0 ? OFFLINE : FAILED };
}
