import { subscribeSync, syncStatus, type SyncStatus } from "@/lib/share-client/owner-sync";

/** How long a link to a not-yet-pulled comment waits for the team's first pull. */
export const PULL_WAIT_MS = 10_000;

/** Where the wait reads the owner's sync from; injected so the hook stays testable. */
export interface PullSource {
  status: () => Pick<SyncStatus, "phase" | "pullHeld" | "pulledAt">;
  subscribe: (listener: () => void) => () => void;
}

/** The project's own sync, as `owner-sync` keeps it. */
export function pullSourceOf(projectId: string): PullSource {
  return {
    status: () => syncStatus(projectId),
    subscribe: (listener) => subscribeSync(projectId, listener),
  };
}

/**
 * Whether a pull has answered since the wait began. `pulledAt` rather than
 * `checkedAt`: a push success sets that too, and says nothing of what the
 * link's guests have added. Moving past what it was at the start, not merely
 * being set, so a pull an earlier visit made doesn't count for the viewer's own
 * open. A held pull, an error or a gone link won't deliver more soon, so none
 * of them is worth waiting for.
 */
function settled(startedAt: number | null, status: ReturnType<PullSource["status"]>): boolean {
  if (status.pullHeld || status.phase === "error" || status.phase === "gone") return true;
  return status.pulledAt !== null && (startedAt === null || status.pulledAt > startedAt);
}

/**
 * Calls `onSettled` once, when the pull settles or `PULL_WAIT_MS` passes.
 * Returns a cancel that stops it (and drops the subscription and timer) without calling.
 */
export function waitForPull(source: PullSource, onSettled: () => void): () => void {
  const startedAt = source.status().pulledAt;
  let stop = () => {};
  const finish = () => {
    stop();
    onSettled();
  };
  const timer = setTimeout(finish, PULL_WAIT_MS);
  const unsubscribe = source.subscribe(() => {
    if (settled(startedAt, source.status())) finish();
  });
  stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  if (settled(startedAt, source.status())) finish();
  return stop;
}
