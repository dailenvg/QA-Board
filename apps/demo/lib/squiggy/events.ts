/**
 * Things Squiggy reacts to, emitted by the store's action layer
 * (`lib/store/actions.ts`) after a change is saved, or when a save is refused,
 * and by `WelcomeSignal` on the first page after signing in or joining. Undo restores
 * emit nothing. Closing the summary of an import of this browser's local data
 * emits `imported` when it brought something new into the workspace, `partial`
 * when some of it was left behind.
 */
export type SquiggyEvent =
  | { type: "signed-in"; first: boolean }
  /** The first page after joining `workspace` with an invite. */
  | { type: "joined"; workspace: string }
  | { type: "comment-resolved" }
  | { type: "project-created"; projectName: string }
  | { type: "item-deleted"; item: "project" | "folder" | "comment" | "reply" }
  | { type: "project-archived" }
  /** A project set to Approved by hand (only that stage: the others pass without a reaction). */
  | { type: "stage-changed"; stage: "approved" }
  /** A client's sign-off this browser sees for the first time (`use-sign-off-sighting.ts`). */
  | { type: "review-signed-off"; name: string; projectName: string }
  | { type: "save-failed" }
  | { type: "imported"; partial: boolean }
  /** A folder link made for `folderName` (4b-4 §5.3): the "invite sent → talking" family. */
  | { type: "folder-shared"; folderName: string };

export type SquiggyEventType = SquiggyEvent["type"];

/** The latest event and when it happened (ms since the epoch). */
export interface SquiggyEventRecord {
  event: SquiggyEvent;
  at: number;
}

type Listener = (record: SquiggyEventRecord) => void;

const listeners = new Set<Listener>();
let latest: SquiggyEventRecord | null = null;

/** Tells every listener. Never throws back into the action that emitted it. */
export function emitSquiggy(event: SquiggyEvent): void {
  const record = { event, at: Date.now() };
  latest = record;
  for (const listener of listeners) {
    try {
      listener(record);
    } catch (error) {
      console.error(error);
    }
  }
}

/** Calls `listener` on every event from now on. Returns the unsubscribe. */
export function onSquiggy(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The most recent event in this visit, so a Squiggy mounted just after it (a
 * resolve, then straight back to the Overview) can still react.
 */
export function latestSquiggyEvent(): SquiggyEventRecord | null {
  return latest;
}
