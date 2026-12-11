import { snapshotBlobKey } from "../blob-store/keys";
import { emitSquiggy } from "../squiggy/events";
import { pulledReactionEvent } from "../squiggy/pulled-reactions";
import { commentsFor } from "../store/selectors";
import { snapshotsFor } from "../store/snapshots";
import { dispatch, getSnapshot, type StoreState } from "../store/store";
import type { ClientEdit, Comment, Project, ProjectShare, Reply, Snapshot } from "../store/types";
import { storeWorkspaceBlob } from "../workspace-client/blob-upload";
import { whenSaved, workspaceBlobs } from "../workspace-client/workspace-store";
import { ownerApi } from "./api";
import type { ShareChanges, ShareState } from "../share/types";
import { batchChange, diffState } from "./diff";
import {
  clientReplyIds,
  fromSharedComment,
  fromSharedReply,
  fromSharedSnapshot,
  localBlobKey,
  teamOnlyIds,
  toShareState,
} from "./share-state";

export type SyncPhase = "idle" | "syncing" | "error" | "gone";

/**
 * How a push ended: the link has everything, images included (`done`); it failed and tries again
 * by itself (`failed`); the link is gone (`gone`); or this tab holds no link for the project
 * (`missing`).
 */
export type PushOutcome = "done" | "failed" | "gone" | "missing";

export interface SyncStatus {
  phase: SyncPhase;
  /** Client additions are waiting on a temporary error; the next pull tries again. */
  pullHeld: boolean;
  /** Last successful push or pull in this visit. */
  checkedAt: number | null;
  /** Last successful pull in this visit (not a push): when a link's comment can be looked for. */
  pulledAt: number | null;
  /** Images still to upload, while uploading. */
  uploading: { done: number; total: number } | null;
}

const RETRY_MS = [2_000, 5_000, 15_000, 30_000];
const IDLE: SyncStatus = {
  phase: "idle",
  pullHeld: false,
  checkedAt: null,
  pulledAt: null,
  uploading: null,
};

interface Controller {
  status: SyncStatus;
  listeners: Set<() => void>;
  /** The push on its way, pushes again for changes made meanwhile included. */
  running: Promise<PushOutcome> | null;
  /** A change arrived while a push was in flight; push again after it. */
  dirty: boolean;
  attempts: number;
  retry: ReturnType<typeof setTimeout> | null;
}

const controllers = new Map<string, Controller>();

function controller(projectId: string): Controller {
  let found = controllers.get(projectId);
  if (!found) {
    found = {
      status: IDLE,
      listeners: new Set(),
      running: null,
      dirty: false,
      attempts: 0,
      retry: null,
    };
    controllers.set(projectId, found);
  }
  return found;
}

function update(projectId: string, change: Partial<SyncStatus>): void {
  const entry = controller(projectId);
  entry.status = { ...entry.status, ...change };
  for (const listener of entry.listeners) listener();
}

export function subscribeSync(projectId: string, listener: () => void): () => void {
  const entry = controller(projectId);
  entry.listeners.add(listener);
  return () => entry.listeners.delete(listener);
}

export function syncStatus(projectId: string): SyncStatus {
  return controller(projectId).status;
}

/** The project as it is in the store right now. */
function current(projectId: string): { project: Project; share: ProjectShare } | null {
  const state = getSnapshot();
  if (state.status !== "ready") return null;
  const project = state.data.projects.find((entry) => entry.id === projectId);
  return project?.share ? { project, share: project.share } : null;
}

/** What a push sends, and what it leaves as the link has it (`diffState`). */
interface LocalState {
  state: ShareState;
  /** Clients' replies: sent only while the link lacks them. */
  settled: Set<string>;
  /** What the owner keeps to the team: never asked to be deleted (`teamOnlyIds`). */
  kept: Set<string>;
}

/**
 * What the project pushes, which of its replies are clients', and what it
 * keeps to the team.
 */
function stateOf(project: Project): LocalState | null {
  const state = getSnapshot();
  if (state.status !== "ready") return null;
  const { data } = state;
  return {
    state: toShareState(
      project,
      commentsFor(data, project.id),
      snapshotsFor(data, project.id),
      data.replies,
    ),
    settled: clientReplyIds(data.replies, project.id),
    kept: teamOnlyIds(project.id, data.comments, data.replies),
  };
}

/** The ids of the project's comments in the store right now. */
function commentIdsOf(projectId: string): Set<string> {
  const state = getSnapshot();
  if (state.status !== "ready") return new Set();
  return new Set(commentsFor(state.data, projectId).map((comment) => comment.id));
}

/** Uploads the images the share asked for, read from the workspace. */
async function uploadMissing(project: Project, share: ProjectShare, keys: readonly string[]) {
  let done = 0;
  update(project.id, { uploading: keys.length ? { done, total: keys.length } : null });
  for (const key of keys) {
    const local = localBlobKey(key, project);
    const blob = local ? await workspaceBlobs()?.get(local) : null;
    // An image the workspace doesn't have stays missing for clients too; nothing to retry.
    if (blob) {
      const uploaded = await ownerApi.upload(share, key, blob);
      if (!uploaded.ok && uploaded.status !== 413 && uploaded.status !== 422) return false;
    }
    done += 1;
    update(project.id, { uploading: { done, total: keys.length } });
  }
  update(project.id, { uploading: null });
  return true;
}

function scheduleRetry(projectId: string): void {
  const entry = controller(projectId);
  const delay = RETRY_MS[Math.min(entry.attempts, RETRY_MS.length - 1)] ?? 30_000;
  entry.attempts += 1;
  if (entry.retry) clearTimeout(entry.retry);
  entry.retry = setTimeout(() => {
    entry.retry = null;
    void pushNow(projectId);
  }, delay);
}

/**
 * Brings the share up to date with the owner's state: reads the server's
 * manifest, sends only what differs, in batches small enough for any request
 * limit, then uploads the images the server still lacks. Failures retry with
 * backoff; a 404 means the link was revoked (or the server forgot it).
 *
 * It first waits for the workspace's queued saves, then reads the state they
 * left: a comment made team only or shown again is pushed only once the server
 * has it, or as it was again once refused (a client replied, D10). So a push
 * never runs ahead of a change the server might refuse, and the one after
 * Show to client carries it (B1).
 *
 * Called while a push is on its way, it pushes again once that one is done, and
 * both callers get how the last one ended: a caller that must know the link has
 * everything (a folder link adds a project only then, 4b-4 §5.3) waits for it.
 */
export function pushNow(projectId: string): Promise<PushOutcome> {
  const entry = controller(projectId);
  if (entry.running) {
    entry.dirty = true;
    return entry.running;
  }
  entry.running = pushUntilClean(projectId);
  return entry.running;
}

/**
 * Pushes, and again while changes arrived meanwhile, until one fails or none did. It lets go of
 * `running` in the same step as its last look at `dirty`, so no change can slip between them.
 */
async function pushUntilClean(projectId: string): Promise<PushOutcome> {
  const entry = controller(projectId);
  try {
    let outcome: PushOutcome;
    do {
      entry.dirty = false;
      outcome = await pushOnce(projectId);
    } while (outcome === "done" && entry.dirty);
    return outcome;
  } finally {
    entry.running = null;
  }
}

async function pushOnce(projectId: string): Promise<PushOutcome> {
  await whenSaved();
  const found = current(projectId);
  const local = found && stateOf(found.project);
  if (!found || !local) return "missing";
  update(projectId, { phase: "syncing" });
  const outcome = await sendChanges(found.project, found.share, local);
  if (outcome === "gone") {
    update(projectId, { phase: "gone", uploading: null });
    return "gone";
  }
  if (outcome === "failed") {
    update(projectId, { phase: "error", uploading: null });
    scheduleRetry(projectId);
    return "failed";
  }
  controller(projectId).attempts = 0;
  const at = Date.now();
  dispatch({ type: "share/synced", id: projectId, at });
  update(projectId, { phase: "idle", checkedAt: at });
  return "done";
}

async function sendChanges(
  project: Project,
  share: ProjectShare,
  { state, settled, kept }: LocalState,
): Promise<"done" | "failed" | "gone"> {
  const manifest = await ownerApi.manifest(share);
  if (!manifest.ok) return manifest.status === 404 ? "gone" : "failed";
  let missing = manifest.value.missingBlobs;
  const changes = diffState(state, manifest.value, settled, kept);
  for (const batch of batchChange(changes, share.cursor)) {
    const applied = await ownerApi.change(share, batch);
    if (!applied.ok) return applied.status === 404 ? "gone" : "failed";
    missing = applied.value.missingBlobs;
  }
  return (await uploadMissing(project, share, missing)) ? "done" : "failed";
}

type Copied = "copied" | "missing" | "retry";

/**
 * Copies a client image into the workspace: "missing" when the share can
 * never send it (a 404 or another permanent answer), "retry" when the failure
 * is temporary (network, server error) or the workspace couldn't take it.
 */
async function copyBlob(share: ProjectShare, projectId: string, key: string): Promise<Copied> {
  const fetched = await ownerApi.download(share, key);
  if (!fetched.ok) return fetched.permanent ? "missing" : "retry";
  return (await storeWorkspaceBlob(projectId, key, fetched.blob)).ok ? "copied" : "retry";
}

/**
 * Merges what arrived. A comment whose crop is gone for good comes without
 * it. An edit to a comment pulled before brings only its new words: its crop
 * is already here. A client's reply merges only under a comment that's here
 * or arriving with it; otherwise (its comment held back, or deleted here and
 * not yet on the link) it's held, so the cursor stays and the next pull
 * brings it again, once its comment has come or the push has taken it away.
 * Guests' reactions pass as they came, and never hold the cursor: the
 * reducer skips one whose target isn't here, and the server's mirror keeps it.
 */
async function collect(share: ProjectShare, projectId: string, changes: ShareChanges) {
  let held = false;
  const snapshots: Snapshot[] = [];
  for (const snapshot of changes.snapshots) {
    const copied = await copyBlob(share, projectId, snapshotBlobKey(snapshot.id));
    if (copied === "retry") held = true;
    // A missing image still merges: the snapshot shows its "not available" state.
    else snapshots.push(fromSharedSnapshot(snapshot, projectId));
  }
  const edits: ClientEdit[] = changes.comments.flatMap((comment) =>
    comment.edited && comment.editedAt !== undefined
      ? [{ id: comment.id, body: comment.body, editedAt: comment.editedAt }]
      : [],
  );
  const comments: Comment[] = [];
  for (const comment of changes.comments.filter((entry) => !entry.edited)) {
    const copied = comment.crop ? await copyBlob(share, projectId, `crop:${comment.id}`) : "copied";
    if (copied === "retry") {
      held = true;
      continue;
    }
    const { crop: _gone, ...withoutCrop } = comment;
    const pulled = fromSharedComment(copied === "missing" ? withoutCrop : comment, projectId);
    // Pulls bring clients' comments only; the workspace marks them so too once saved.
    comments.push({ ...pulled, fromClient: true });
  }
  const placed = new Set([...commentIdsOf(projectId), ...comments.map((comment) => comment.id)]);
  const replies: Reply[] = [];
  for (const reply of changes.replies) {
    if (placed.has(reply.commentId)) replies.push(fromSharedReply(reply, projectId));
    else held = true;
  }
  return { snapshots, comments, replies, edits, reactions: changes.reactions ?? [], held };
}

/** Tells Squiggy about guests' reactions a merge just put on, compared with `before` it. */
function reactionsMerged(before: StoreState, projectId: string): void {
  const after = getSnapshot();
  if (before.status !== "ready" || after.status !== "ready") return;
  const event = pulledReactionEvent(before.data, after.data, projectId);
  if (event) emitSquiggy(event);
}

/**
 * Pulls client comments, replies and snapshots added since the last pull (and
 * clients' edits and reactions since), copies their images into the workspace, then merges them
 * (idempotent by id; an edit only reaches a comment still here), which saves
 * them and the new pull position to the workspace too. Only a temporary failure,
 * or a reply whose comment isn't here, holds the cursor back, so the next pull
 * asks again; an image that can never arrive doesn't stall anything. While
 * anything is held, sync isn't shown as done. A merge that puts guests' reactions on
 * makes Squiggy play the most common of them, once (D27); one that only takes some off doesn't.
 */
export async function pullNow(projectId: string): Promise<void> {
  const found = current(projectId);
  if (!found) return;
  const { share } = found;
  const result = await ownerApi.pull(share);
  if (!result.ok) {
    update(projectId, result.status === 404 ? { phase: "gone" } : { pullHeld: true });
    return;
  }
  const { snapshots, comments, replies, edits, reactions, held } = await collect(
    share,
    projectId,
    result.value,
  );
  const cursor = held ? share.cursor : result.value.cursor;
  const at = Date.now();
  const arrived =
    comments.length + replies.length + snapshots.length + edits.length + reactions.length;
  if (arrived > 0 || cursor !== share.cursor) {
    const before = getSnapshot();
    dispatch({
      type: "share/merge",
      id: projectId,
      comments,
      replies,
      snapshots,
      edits,
      reactions,
      cursor,
      at,
    });
    if (reactions.length > 0) reactionsMerged(before, projectId);
  }
  update(projectId, held ? { pullHeld: true } : { pullHeld: false, checkedAt: at, pulledAt: at });
}

/** Push and pull now (the Retry buttons). */
export function syncNow(projectId: string): void {
  void pushNow(projectId);
  void pullNow(projectId);
}

/** Forgets a project's sync state (after revoking or when the link is gone). */
export function resetSync(projectId: string): void {
  const entry = controllers.get(projectId);
  if (entry?.retry) clearTimeout(entry.retry);
  if (entry) {
    entry.attempts = 0;
    entry.dirty = false;
    update(projectId, IDLE);
  }
}
