import type { ReactionId } from "../reactions/reaction-set";

/**
 * Things Squiggy reacts to, emitted by the store's action layer
 * (`lib/store/actions.ts`) after a change is saved, or when a save is refused,
 * and by `WelcomeSignal` on the first page after signing in or joining. Undo restores
 * emit nothing. Closing the summary of an import of this browser's local data
 * emits `imported` when it brought something new into the workspace, `partial`
 * when some of it was left behind. Comment reactions: the viewer's own toggle
 * (`reaction-added`, `reaction-removed`), guests' reactions an owner's pull brings in
 * (`reaction-added`), and others' new reactions the Overview sees (`reactions-arrived`). The
 * viewer's live site (D28, `live-signals.ts`): a fallback the viewer can see (`live-fallback`),
 * pins whose elements are gone (`live-pins-lost`), and site access saved (`site-access-saved`).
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
  | { type: "folder-shared"; folderName: string }
  /** A comment reaction that just went on: the viewer's own, or a batch of guests' pulled in. */
  | { type: "reaction-added"; reaction: ReactionId }
  /** The viewer took back one of their own comment reactions. */
  | { type: "reaction-removed" }
  /** The live site fell back where the viewer can see it: once per visit per reason (D28). */
  | { type: "live-fallback" }
  /** A live pin's element is gone from its page: once per page (D28). */
  | { type: "live-pins-lost" }
  /** Site access saved for a live website, once its dialog has closed (D28). */
  | { type: "site-access-saved" }
  /**
   * Others' new reactions, the first time this browser sees them on the Overview
   * (`use-reaction-sighting.ts`): `count` of the most common `reaction` on one comment or reply,
   * from `people` people, `subject` its first line ("" for none), in `projectId`'s `commentId`.
   */
  | {
      type: "reactions-arrived";
      reaction: ReactionId;
      count: number;
      people: number;
      subject: string;
      projectId: string;
      commentId: string;
    };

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

/** The event for the viewer's own comment reaction once it sticks: on, or taken back. */
export function ownReactionEvent(reaction: ReactionId, on: boolean): SquiggyEvent {
  return on ? { type: "reaction-added", reaction } : { type: "reaction-removed" };
}
