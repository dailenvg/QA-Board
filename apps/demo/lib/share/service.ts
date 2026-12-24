import { randomUUID } from "node:crypto";
import type { CapturedImage } from "../capture/capture-page";
import type { ClientInfo } from "../client-info/schema";
import { retryOnceOnDeadlock } from "../db/deadlock";
import { liveDomain, type LiveEnv } from "../live/live-config";
import type { ReactionId, Reactions } from "../reactions/reaction-set";
import { sharePersonAvatarSrc } from "../routes";
import { capName } from "../share-client/reviewer-name";
import { toClientBrand } from "./brand";
import { linkTargetKey, withLinkReactions } from "./link-reaction-summaries";
import type { ShareServices } from "./server";
import { blobKind, SHARE_LIMITS, type BlobKind } from "./schemas";
import { sniffImageType } from "./sniff";
import type { ShareStore } from "./store";
import { createSecret, createShareId, hashSecret, isSecretShape, secretMatches } from "./tokens";
import { digest } from "./digest";
import { pageBlobKey } from "./keys";
import { isExpired, rescheduledExpiry, shareExpiresAt } from "./retention";
import { closure, CLOSURE_ERRORS, type Closure } from "./review-state";
import { DEFAULT_REVIEW_WINDOW_HOURS, effectiveDeadline } from "./review-window";
import type {
  CapturedSnapshot,
  ClientComment,
  ClientReactionOutcome,
  ClientReply,
  ClientReplyOutcome,
  ClientSignOff,
  ClientView,
  CreatedShare,
  FolderLinkRecord,
  LinkReactionTarget,
  PostedComment,
  PulledComment,
  ShareChange,
  ShareManifest,
  Sequenced,
  SharedComment,
  SharedProject,
  SharedReply,
  SharedSnapshot,
  ShareChanges,
  ShareRecord,
  ShareState,
  SignOff,
  SignOffInput,
  TeamAvatar,
  TeamOnlyIds,
} from "./types";

export type Failure = {
  ok: false;
  status: 400 | 403 | 404 | 409 | 413 | 415 | 422;
  error: string;
};
export type Outcome<T> = { ok: true; value: T } | Failure;
export type { CreatedShare } from "./types";

const fail = (status: Failure["status"], error: string): Failure => ({ ok: false, status, error });
const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });

/**
 * A client's new comment, before the server sets its status and timestamps,
 * with the browser it's posted from (the request's user agent included):
 * stored beside the comment, never in it (052).
 */
export type ClientCommentInput = Omit<
  SharedComment,
  "status" | "createdAt" | "updatedAt" | "resolvedAt" | "editedAt"
> & { clientInfo?: ClientInfo };

/**
 * A client's new reply, before the server sets its time, with the browser it's
 * posted from (the request's user agent included): stored beside it (054).
 */
export type ClientReplyInput = Omit<SharedReply, "createdAt" | "editedAt"> & {
  clientInfo?: ClientInfo;
};

// ── Access ─────────────────────────────────────────────────────────────────

/**
 * The share while it's live at `now`: an expired one is gone at once, even
 * before the daily cron deletes it, and answers exactly like a revoked one.
 */
export function live(share: ShareRecord | null, now: number): ShareRecord | null {
  return share && !isExpired(share.expiresAt, now) ? share : null;
}

/**
 * The share, if `ownerKey` is its owner key and it hasn't expired at `now`.
 * Unknown, revoked, expired and wrong key all look the same.
 */
export async function ownerShare(
  store: ShareStore,
  shareId: string,
  ownerKey: string | null,
  now: number,
): Promise<ShareRecord | null> {
  if (!ownerKey || !isSecretShape(ownerKey)) return null;
  const share = await store.byId(shareId);
  return share && secretMatches(ownerKey, share.ownerKeyHash) ? live(share, now) : null;
}

/** The share a client link opens at `now`. Unknown, revoked and expired tokens look the same. */
export async function clientShare(
  store: ShareStore,
  token: string,
  now: number,
): Promise<ShareRecord | null> {
  if (!isSecretShape(token)) return null;
  const share = await store.byTokenHash(hashSecret(token));
  return share && secretMatches(token, share.tokenHash) ? live(share, now) : null;
}

/**
 * Whether a client link that doesn't open (`clientShare` is null) is only
 * paused: its workspace is suspended, and it opens again once that's lifted.
 * Unknown, revoked and expired tokens are false.
 */
export async function isPausedShare(
  store: ShareStore,
  token: string,
  now: number,
): Promise<boolean> {
  if (!isSecretShape(token)) return false;
  const share = await store.pausedByTokenHash(hashSecret(token));
  return share !== null && secretMatches(token, share.tokenHash) && live(share, now) !== null;
}

// ── Blob bookkeeping ───────────────────────────────────────────────────────

/** Where a comment row's crop is stored: its claim's key, else `crop:<id>`. */
function cropKeyOfRow(row: Sequenced<SharedComment>): string | null {
  return row.item.crop ? (row.cropKey ?? `crop:${row.item.id}`) : null;
}

/** Every blob key the share's data points at (comments' crops where their rows say). */
export function referencedKeys(
  project: SharedProject,
  snapshots: readonly SharedSnapshot[],
  comments: readonly Sequenced<SharedComment>[],
): Set<string> {
  const { source } = project;
  return new Set([
    ...(source.kind === "pages" ? source.pages.map((page) => pageBlobKey(page.id, page.rev)) : []),
    ...snapshots.map((snapshot) => `snapshot:${snapshot.id}`),
    ...comments.flatMap((row) => cropKeyOfRow(row) ?? []),
  ]);
}

/** Keys the owner can upload (a client's per-claim crop keys aren't among them). */
const OWNER_UPLOADABLE =
  /^(page:[A-Za-z0-9_-]{1,64}(:\d{1,9})?|(snapshot|crop):[A-Za-z0-9_-]{1,64})$/;

const items = <T>(rows: readonly Sequenced<T>[]) => rows.map((row) => row.item);

async function currentKeys(store: ShareStore, share: ShareRecord): Promise<Set<string>> {
  const [snapshots, comments] = await Promise.all([
    store.snapshots(share.id),
    store.comments(share.id),
  ]);
  return referencedKeys(share.project, items(snapshots), comments);
}

/** Referenced blobs not stored yet: what the owner should upload next. */
async function missingBlobs(store: ShareStore, share: ShareRecord): Promise<string[]> {
  const [referenced, stored] = await Promise.all([
    currentKeys(store, share),
    store.blobSizes(share.id),
  ]);
  const have = new Set(stored.map((blob) => blob.key));
  return [...referenced].filter((key) => OWNER_UPLOADABLE.test(key) && !have.has(key)).sort();
}

/**
 * Stored blobs nothing points at any more, deleted along with their files.
 * Pending snapshots and comments count, so an image stored a moment before its
 * row is confirmed is never swept.
 */
async function dropUnreferenced({ store, blobs }: ShareServices, share: ShareRecord) {
  const [snapshots, comments, stored] = await Promise.all([
    store.snapshots(share.id, { includePending: true }),
    store.comments(share.id, { includePending: true }),
    store.blobSizes(share.id),
  ]);
  const referenced = referencedKeys(share.project, items(snapshots), comments);
  const stale = stored.map((blob) => blob.key).filter((key) => !referenced.has(key));
  await blobs.discard(await store.deleteBlobs(share.id, stale));
}

/** `dropUnreferenced` for a share by id, once something took rows off it; nothing when it's gone. */
export async function sweepShareBlobs(services: ShareServices, shareId: string): Promise<void> {
  const share = await services.store.byId(shareId);
  if (share) await dropUnreferenced(services, share);
}

/** Checks size limits and the image type, then stores the bytes under `key`. */
async function storeBlob(
  { store, blobs }: ShareServices,
  share: ShareRecord,
  key: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<Outcome<{ key: string; size: number }>> {
  const kind: BlobKind = blobKind(key);
  if (bytes.length === 0) return fail(400, "empty");
  if (bytes.length > SHARE_LIMITS.blobBytes[kind]) return fail(413, "too-large");
  const contentType = sniffImageType(bytes);
  if (!contentType) return fail(415, "not-an-image");
  const sizes = await store.blobSizes(share.id);
  const others = sizes.filter((blob) => blob.key !== key).reduce((sum, blob) => sum + blob.size, 0);
  if (others + bytes.length > SHARE_LIMITS.totalBytes) return fail(413, "share-full");
  const previous = await store.getBlob(share.id, key);
  const location = await blobs.save(share.id, key, bytes, contentType, signal);
  await store.putBlob(share.id, { key, contentType, size: bytes.length, location });
  if (previous) await blobs.discard([previous.location]);
  return ok({ key, size: bytes.length });
}

// ── Owner ──────────────────────────────────────────────────────────────────

export async function createShare(
  services: ShareServices,
  state: ShareState,
  now: number,
): Promise<CreatedShare> {
  const { store } = services;
  const token = createSecret();
  const ownerKey = createSecret();
  const expiresAt = shareExpiresAt(state.project, now);
  const share: ShareRecord = {
    id: createShareId(),
    tokenHash: hashSecret(token),
    ownerKeyHash: hashSecret(ownerKey),
    project: state.project,
    createdAt: now,
    updatedAt: now,
    expiresAt,
    reviewWindowHours: DEFAULT_REVIEW_WINDOW_HOURS,
    password: null,
    clientName: null,
  };
  await store.create(share);
  for (const snapshot of state.snapshots) await store.upsertSnapshot(share.id, snapshot, "owner");
  for (const comment of state.comments) await store.upsertComment(share.id, comment, "owner");
  for (const reply of state.replies) await store.upsertReply(share.id, reply);
  return {
    shareId: share.id,
    token,
    ownerKey,
    missingBlobs: await missingBlobs(store, share),
    createdAt: now,
    expiresAt,
  };
}

/** Of `ids`, the rows the owner may delete: its own, and client rows it has pulled (seq ≤ cursor). */
function deletable<T extends { id: string }>(
  rows: readonly Sequenced<T>[],
  ids: readonly string[],
  cursor: number,
): string[] {
  const wanted = new Set(ids);
  return rows
    .filter((row) => wanted.has(row.item.id) && (row.origin === "owner" || row.seq <= cursor))
    .map((row) => row.item.id);
}

/** Of the link's rows, the owner's whose ids are in `ids`. */
function ownerRowsOf<T extends { id: string }>(
  rows: readonly Sequenced<T>[],
  ids: ReadonlySet<string>,
): string[] {
  return rows
    .filter((row) => row.origin === "owner" && ids.has(row.item.id))
    .map((row) => row.item.id);
}

/**
 * `change` with what the project keeps to its team (`hidden`) taken out
 * (D41, layer 2): no team-only comment or reply goes in, nor any reply under
 * a team-only comment, and the owner's rows of them already on the link are
 * deleted. A stale tab (an older bundle, another member's) can't publish one.
 */
function clientVisible(
  change: ShareChange,
  hidden: TeamOnlyIds,
  comments: readonly Sequenced<SharedComment>[],
  replies: readonly Sequenced<SharedReply>[],
): ShareChange {
  return {
    ...change,
    comments: change.comments.filter((comment) => !hidden.comments.has(comment.id)),
    replies: change.replies.filter(
      (reply) => !hidden.replies.has(reply.id) && !hidden.comments.has(reply.commentId),
    ),
    deleteComments: [...change.deleteComments, ...ownerRowsOf(comments, hidden.comments)],
    deleteReplies: [...change.deleteReplies, ...ownerRowsOf(replies, hidden.replies)],
  };
}

/**
 * Deletes the owner's rows of what the share's project keeps to its team: a
 * link made before it had a project (`createShare` is anonymous) may hold
 * some. Run under the share's lock (`withShareLock`); the caller drops their
 * crops once that commits (`sweepShareBlobs`). How many rows went.
 */
export async function purgeTeamOnly(store: ShareStore, shareId: string): Promise<number> {
  // One after another: `store` is bound to one transaction's connection.
  const hidden = await store.teamOnlyIds(shareId);
  const comments = await store.comments(shareId, { includePending: true });
  const replies = await store.replies(shareId);
  const commentIds = ownerRowsOf(comments, hidden.comments);
  const replyIds = ownerRowsOf(replies, hidden.replies);
  await store.deleteReplies(shareId, replyIds);
  await store.deleteComments(shareId, commentIds);
  return commentIds.length + replyIds.length;
}

/** How many rows remain after upserting and deleting. */
function countAfter<T extends { id: string }>(
  rows: readonly Sequenced<T>[],
  upserts: readonly T[],
  deletes: readonly string[],
): number {
  const ids = new Set(rows.map((row) => row.item.id));
  for (const item of upserts) ids.add(item.id);
  for (const deleted of deletes) ids.delete(deleted);
  return ids.size;
}

/** What the server holds, by content digest, plus the images it still lacks. */
export async function shareManifest(store: ShareStore, share: ShareRecord): Promise<ShareManifest> {
  const [snapshots, comments, replies] = await Promise.all([
    store.snapshots(share.id),
    store.comments(share.id),
    store.replies(share.id),
  ]);
  const digests = <T extends { id: string }>(rows: readonly Sequenced<T>[]) =>
    rows.map((row) => ({ id: row.item.id, digest: digest(row.item) }));
  return {
    project: digest(share.project),
    snapshots: digests(snapshots),
    comments: digests(comments),
    replies: digests(replies),
    missingBlobs: await missingBlobs(store, share),
    expiresAt: share.expiresAt,
  };
}

/**
 * Applies one batch of the owner's changes. The owner wins on everything it
 * sends (the last push wins), except a client's comment, where it only moves
 * the pin's page (the client's words and the server's resolve stay,
 * `upsertComment`), and a client's reply, which it never changes
 * (`upsertReply`). Comments go in before replies, so a reply's comment is
 * there first. Deletes reach only rows it has seen, so client additions it
 * hasn't pulled yet survive. A share holds at most 200 snapshots, 1000
 * comments and 5000 replies.
 */
export async function applyChanges(
  services: ShareServices,
  share: ShareRecord,
  sent: ShareChange,
  now: number,
): Promise<Outcome<{ missingBlobs: string[] }>> {
  const { store } = services;
  // The rows are written under the share's lock, which a team-only change takes too (D41).
  const written = await store.withShareLock(share.id, (locked) =>
    writeChanges(locked, share, sent, now),
  );
  if (!written.ok) return written;
  const updated = sent.project ? { ...share, project: sent.project } : share;
  await store.deleteStalePending(share.id, now - PENDING_STALE_MS);
  await dropUnreferenced(services, updated);
  return ok({ missingBlobs: await missingBlobs(store, updated) });
}

/** `applyChanges`' row writes, on a store holding the share's lock. */
async function writeChanges(
  store: ShareStore,
  share: ShareRecord,
  sent: ShareChange,
  now: number,
): Promise<Outcome<null>> {
  // One after another: `store` holds the share's lock on one transaction's connection.
  const hidden = await store.teamOnlyIds(share.id);
  const snapshots = await store.snapshots(share.id);
  const comments = await store.comments(share.id);
  const replies = await store.replies(share.id);
  const change = clientVisible(sent, hidden, comments, replies);
  const deleteSnapshots = deletable(snapshots, change.deleteSnapshots, change.cursor);
  const deleteComments = deletable(comments, change.deleteComments, change.cursor);
  const deleteReplies = deletable(replies, change.deleteReplies, change.cursor);
  if (
    countAfter(snapshots, change.snapshots, deleteSnapshots) > SHARE_LIMITS.snapshots ||
    countAfter(comments, change.comments, deleteComments) > SHARE_LIMITS.comments ||
    countAfter(replies, change.replies, deleteReplies) > SHARE_LIMITS.replies
  ) {
    return fail(413, "share-full");
  }
  if (change.project) {
    // Retention counts from the project's creation once it says when that was (see `retention.ts`).
    // A workspace's share has no deletion date to move.
    const expiresAt =
      share.expiresAt === null
        ? null
        : rescheduledExpiry(share.expiresAt, change.project, share.createdAt, now);
    await store.setProject(share.id, change.project, now, expiresAt);
  }
  for (const snapshot of change.snapshots) await store.upsertSnapshot(share.id, snapshot, "owner");
  for (const comment of change.comments) await store.upsertComment(share.id, comment, "owner");
  for (const reply of change.replies) await store.upsertReply(share.id, reply);
  await store.deleteSnapshots(share.id, deleteSnapshots);
  await store.deleteReplies(share.id, deleteReplies);
  await store.deleteComments(share.id, deleteComments);
  return ok(null);
}

/** The highest of a row's sequences: its insert's, and its latest client edit's. */
const lastSeq = (row: Sequenced<unknown>) => Math.max(row.seq, row.editSeq ?? 0);

/** A client's comment or reply as the owner pulls it: with the browser it was posted from, when recorded. */
const withClientInfo = <T>(row: Sequenced<T>): T | (T & { clientInfo: ClientInfo }) =>
  row.clientInfo ? { ...row.item, clientInfo: row.clientInfo } : row.item;

/**
 * Client additions after `since`, in order (with their browser details), then
 * client edits after it to comments pulled before (`edited`, 4.12), and guests'
 * comment reactions changed after it, taken-back ones included, with the cursor
 * to ask from next time: past every addition, edit and reaction sent, so each
 * comes once. A client's reply comes after its comment's insert (its comment
 * was visible first), so the same pull or an earlier one brings that comment;
 * a reaction comes after its comment or reply the same way.
 */
export async function pullChanges(
  store: ShareStore,
  share: ShareRecord,
  since: number,
): Promise<ShareChanges> {
  const [snapshots, comments, replies, reactions] = await Promise.all([
    store.snapshots(share.id),
    store.comments(share.id),
    store.replies(share.id),
    store.reactionsSince(share.id, since),
  ]);
  const fresh = <T>(rows: readonly Sequenced<T>[]) =>
    rows.filter((row) => row.origin === "client" && row.seq > since);
  const newSnapshots = fresh(snapshots);
  const newComments = fresh(comments);
  const newReplies = fresh(replies);
  const editedComments = comments.filter(
    (row) => row.origin === "client" && row.seq <= since && (row.editSeq ?? 0) > since,
  );
  const sent = [...newSnapshots, ...newComments, ...editedComments, ...newReplies];
  const pulled: PulledComment[] = [
    ...newComments.map(withClientInfo),
    ...editedComments.map((row) => ({ ...row.item, edited: true as const })),
  ];
  return {
    snapshots: items(newSnapshots),
    comments: pulled,
    replies: newReplies.map(withClientInfo),
    reactions: reactions.map(({ seq: _seq, ...reaction }) => reaction),
    cursor: Math.max(since, ...sent.map(lastSeq), ...reactions.map((reaction) => reaction.seq)),
    expiresAt: share.expiresAt,
  };
}

export interface UploadProgress {
  key: string;
  /** True once the whole image is stored. */
  complete: boolean;
  /** Bytes received so far (the whole image once complete). */
  size: number;
}

function joinParts(parts: ReadonlyArray<{ bytes: Uint8Array }>): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.bytes.length, 0));
  let offset = 0;
  for (const { bytes } of parts) {
    joined.set(bytes, offset);
    offset += bytes.length;
  }
  return joined;
}

/**
 * An owner upload, whole (`parts` 1) or as part `part` of `parts`, each at
 * most `SHARE_LIMITS.transferBytes`. Parts are kept until the last one
 * arrives, then joined and checked like a whole upload. Part 0 starts over.
 * Only blobs the share's data points at are accepted.
 */
export async function putOwnerBlob(
  services: ShareServices,
  share: ShareRecord,
  key: string,
  bytes: Uint8Array,
  { part, parts }: { part: number; parts: number } = { part: 0, parts: 1 },
): Promise<Outcome<UploadProgress>> {
  const { store } = services;
  if (!(await currentKeys(store, share)).has(key)) return fail(422, "not-referenced");
  const limit = SHARE_LIMITS.blobBytes[blobKind(key)];
  const maxParts = Math.ceil(limit / SHARE_LIMITS.transferBytes);
  if (!(parts >= 1 && parts <= maxParts && part >= 0 && part < parts)) return fail(400, "bad-part");
  if (bytes.length > SHARE_LIMITS.transferBytes) return fail(413, "too-large");
  if (parts === 1) {
    const stored = await storeBlob(services, share, key, bytes);
    return stored.ok ? ok({ key, complete: true, size: stored.value.size }) : stored;
  }
  if (part === 0) await store.deleteBlobParts(share.id, key);
  await store.putBlobPart(share.id, key, part, bytes);
  const received = await store.blobParts(share.id, key);
  const size = received.reduce((sum, entry) => sum + entry.bytes.length, 0);
  if (size > limit) {
    await store.deleteBlobParts(share.id, key);
    return fail(413, "too-large");
  }
  const complete =
    received.length === parts && received.every((entry, index) => entry.part === index);
  if (!complete) return ok({ key, complete: false, size });
  await store.deleteBlobParts(share.id, key);
  const stored = await storeBlob(services, share, key, joinParts(received));
  return stored.ok ? ok({ key, complete: true, size: stored.value.size }) : stored;
}

/** Deletes the share, its rows and its blob files. The link stops working at once. */
export async function revokeShare({ store, blobs }: ShareServices, share: Pick<ShareRecord, "id">) {
  await blobs.discard(await store.remove(share.id));
}

// ── Reads (owner and client) ───────────────────────────────────────────────

export async function readBlob(
  { store, blobs }: ShareServices,
  share: ShareRecord,
  key: string,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  // `crop:<id>` is a comment's public crop key; its row says where the bytes really are, and
  // without a visible comment with a crop there's nothing to serve (A42): a comment gone team
  // only takes its crop off the link at once, whatever blob is left behind.
  const comment = /^crop:([A-Za-z0-9_-]+)$/.exec(key)?.[1];
  const resolved = comment ? await store.cropKeyOf(share.id, comment) : key;
  if (!resolved) return null;
  const stored = await store.getBlob(share.id, resolved);
  if (!stored) return null;
  const bytes = await blobs.read(stored.location);
  return bytes ? { bytes, contentType: stored.contentType } : null;
}

/** When the share's review window closes (epoch ms), Extend included; null when it has no limit. */
export function shareReviewEndsAt(share: ShareRecord): number | null {
  return effectiveDeadline(share.createdAt, share.reviewWindowHours, share.extendedUntil ?? null);
}

/** Whether the share takes client comments at `now`, and if not, why (`closure`). */
export function shareClosure(share: ShareRecord, now: number): Closure {
  return closure(
    {
      reviewEndsAt: shareReviewEndsAt(share),
      commentsPaused: share.commentsPausedAt !== undefined,
      signedOff: share.signOff !== undefined,
    },
    now,
  );
}

/** A sign-off as a guest reads it: who, when, their note and the counts, never its id. */
export function clientSignOff({ name, at, note, commentCount, openCount }: SignOff): ClientSignOff {
  return { name, at, ...(note ? { note } : {}), commentCount, openCount };
}

/**
 * Pinned where a screenshot is taken: on a snapshot, a page or the live site; not on an older
 * website's plain frame.
 */
const screenshotted = (comment: SharedComment) =>
  Boolean(comment.snapshotId || comment.pageId || comment.live);

/**
 * A comment as the guest reads it: a team member's says so, with their avatar
 * on this link (`token`'s) when there's one (4.11). Never their id or email.
 * A client's on a snapshot or page without a crop was posted without its
 * screenshot, and says so.
 */
function guestComment(
  { item: comment, origin }: Sequenced<SharedComment>,
  team: ReadonlyMap<string, TeamAvatar | null>,
  token: string,
): ClientComment {
  if (!team.has(comment.id)) {
    const pending = origin === "client" && screenshotted(comment) && !comment.crop;
    return pending ? { ...comment, screenshotPending: true } : comment;
  }
  const avatar = team.get(comment.id);
  return {
    ...comment,
    team: true,
    ...(avatar ? { authorAvatar: sharePersonAvatarSrc(token, avatar.key, avatar.version) } : {}),
  };
}

/**
 * A reply as the guest reads it: a team member's says so, with their avatar on
 * this link when there's one, as `guestComment`. Only its data: never the
 * browser it was posted from.
 */
function guestReply(
  { item: reply }: Sequenced<SharedReply>,
  team: ReadonlyMap<string, TeamAvatar | null>,
  token: string,
): ClientReply {
  if (!team.has(reply.id)) return reply;
  const avatar = team.get(reply.id);
  return {
    ...reply,
    team: true,
    ...(avatar ? { authorAvatar: sharePersonAvatarSrc(token, avatar.key, avatar.version) } : {}),
  };
}

/**
 * Whether the link's guests get the live site (D41, F8): a website project, with live websites
 * on for its workspace and a live domain to serve them from, as a mint needs. Otherwise they
 * never ask for a session, and see nothing of live websites.
 */
export async function linkTakesLive(
  store: ShareStore,
  share: ShareRecord,
  env: LiveEnv = process.env,
): Promise<boolean> {
  if (share.project.source.kind !== "url" || liveDomain(env) === null) return false;
  return store.liveProxyOn(share.id);
}

/**
 * The share as a guest with its `token` sees it. Through a folder link (`folder`), the folder
 * link's client name stands in for the share's, never the share's own (D9), and the view says
 * which folder it came from, for the way back. Each comment and reply carries its reactions
 * (`ShareStore.reactions`), the guest's own (`reactorKey`, from their reactor cookie) marked.
 * `live`: whether they get the live site (`linkTakesLive`).
 */
export async function clientView(
  store: ShareStore,
  share: ShareRecord,
  token: string,
  folder: FolderLinkRecord | null = null,
  reactorKey: string | null = null,
): Promise<ClientView> {
  const [snapshots, comments, replies, brand, team, teamReplies, reactions, live] =
    await Promise.all([
      store.snapshots(share.id),
      store.comments(share.id),
      store.replies(share.id),
      store.brandOf(share.id),
      store.teamAuthors(share.id),
      store.teamReplyAuthors(share.id),
      store.reactions(share.id, reactorKey),
      linkTakesLive(store, share),
    ]);
  return {
    project: share.project,
    brand: toClientBrand(brand),
    clientName: folder ? folder.clientName : share.clientName,
    snapshots: items(snapshots),
    comments: comments.map((row) =>
      withLinkReactions(
        guestComment(row, team, token),
        { commentId: row.item.id, replyId: null },
        reactions,
      ),
    ),
    replies: replies.map((row) =>
      withLinkReactions(
        guestReply(row, teamReplies, token),
        { commentId: row.item.commentId, replyId: row.item.id },
        reactions,
      ),
    ),
    reviewEndsAt: shareReviewEndsAt(share),
    reviewWindowHours: share.reviewWindowHours,
    reviewExtended: share.extendedUntil !== undefined,
    commentsPaused: share.commentsPausedAt !== undefined,
    signOff: share.signOff ? clientSignOff(share.signOff) : null,
    expiresAt: share.expiresAt,
    folder: folder ? { name: folder.folderName, entries: folder.entries } : null,
    live,
  };
}

// ── Client writes ──────────────────────────────────────────────────────────

/**
 * 403 while the share doesn't take client comments at `now`: `signed-off`
 * once a guest has finished the review, `comments-paused` while the team has
 * paused them, `review-closed` once its window is over. Clients can still
 * read. Null while it takes them.
 */
function closedTo(share: ShareRecord, now: number): Failure | null {
  const state = shareClosure(share, now);
  return state === "open" ? null : fail(403, CLOSURE_ERRORS[state]);
}

/**
 * Runs a client's write only while the share takes comments, checked under a
 * share lock on its row (`withReviewLock`) with the store bound to it: a
 * Pause, Extend, Reopen or Finish committed first is what it checks, and one
 * that comes after waits until the write is in. So once a Pause or a
 * sign-off answers, nothing it didn't see gets through. Only the row writes
 * run under it, never an upload or a capture.
 */
async function whileOpen<T>(
  store: ShareStore,
  share: ShareRecord,
  now: number,
  write: (locked: ShareStore) => Promise<T>,
): Promise<Outcome<T>> {
  return store.withReviewLock(share.id, async (current, locked) => {
    const refused = closedTo(current ?? share, now);
    return refused ?? ok(await write(locked));
  });
}

/**
 * A pending claim older than this was orphaned (its request died) and may be
 * reclaimed or expired. Well above the comment route's `maxDuration` (30 s), and
 * a live request can't be hurt by it anyway: confirms and cleanups only touch
 * their own claim.
 */
export const PENDING_STALE_MS = 120_000;

/** A crop upload is abandoned after this, well before the route's 30 s deadline. */
export const CROP_UPLOAD_MS = 20_000;

/**
 * Claims a client comment's id by inserting its row (pending under `claim`
 * when it has a crop). On a conflict: a visible row means it was already
 * posted (409 exists, so the client knows it got through); a pending row
 * younger than `PENDING_STALE_MS` is 409 pending (the client keeps its draft
 * and retries); an older pending row was orphaned and is reclaimed: that
 * stale row is deleted atomically and the id claimed again.
 */
async function claimCommentId(
  services: ShareServices,
  share: ShareRecord,
  comment: SharedComment,
  claim: { claim: string; cropKey: string } | undefined,
  editKeyHash: string,
  now: number,
  clientInfo: ClientInfo | undefined,
): Promise<Outcome<undefined>> {
  const { store } = services;
  const insert = () =>
    whileOpen(store, share, now, (locked) =>
      locked.insertComment(share.id, comment, "client", claim, editKeyHash, clientInfo),
    );
  const first = await insert();
  if (!first.ok) return first;
  if (first.value) return ok(undefined);
  const since = await store.pendingSince(share.id, comment.id);
  if (since === null) return fail(409, "exists");
  const cutoff = now - PENDING_STALE_MS;
  if (since >= cutoff) return fail(409, "pending");
  const reclaimed = await store.deleteStalePending(share.id, cutoff, comment.id);
  if (reclaimed.length === 0) return fail(409, "pending");
  const again = await insert();
  if (!again.ok) return again;
  if (!again.value) return fail(409, "pending");
  // The orphaned claim's crop (its own key) is unreferenced now.
  await dropUnreferenced(services, share);
  return ok(undefined);
}

/** Deletes one blob a request of ours stored under a key only it uses. */
async function discardBlob({ store, blobs }: ShareServices, share: ShareRecord, key: string) {
  await blobs.discard(await store.deleteBlobs(share.id, [key]));
}

/**
 * Removes pending comments and snapshots orphaned by failed requests (older
 * than `PENDING_STALE_MS`) and the images they left. Runs on owner pulls and changes.
 */
export async function expireStalePending(
  services: ShareServices,
  share: ShareRecord,
  now: number,
): Promise<void> {
  const cutoff = now - PENDING_STALE_MS;
  const [comments, snapshots] = await Promise.all([
    services.store.deleteStalePending(share.id, cutoff),
    services.store.deleteStalePendingSnapshots(share.id, cutoff),
  ]);
  if (comments.length + snapshots.length > 0) await dropUnreferenced(services, share);
}

/**
 * Where a client's comment may sit: a website's comments carry no page; on a
 * page project, a comment on a snapshot carries no page, and every other
 * carries one of the project's pages.
 */
function checkPage(project: SharedProject, input: ClientCommentInput): Failure | null {
  const { source } = project;
  if (source.kind === "url" || input.snapshotId) {
    return input.pageId === undefined ? null : fail(422, "unknown-page");
  }
  return source.pages.some((page) => page.id === input.pageId) ? null : fail(422, "unknown-page");
}

/**
 * A client's comment: always active, timestamped by the server (an id that's
 * taken is refused). Its crop, when sent, must come with the rect it shows.
 * Its page must be one of the project's. One placed on the live site (`live`)
 * needs the link to take live comments now (`linkTakesLive`), else 422
 * `live-off` (D43, F5): the guest keeps the draft and its text. Refused once
 * the review window is over. It comes back with a new edit key (`editKey`):
 * only the browser holding it may change the words afterwards
 * (`editClientComment`), and only the key's hash is kept.
 */
export async function addClientComment(
  services: ShareServices,
  share: ShareRecord,
  input: ClientCommentInput,
  crop: Uint8Array | null,
  now: number,
): Promise<Outcome<PostedComment>> {
  const { store } = services;
  const closed = closedTo(share, now);
  if (closed) return closed;
  if (Boolean(crop) !== Boolean(input.crop)) return fail(400, "crop-mismatch");
  if (input.live && !(await linkTakesLive(store, share))) return fail(422, "live-off");
  const misplaced = checkPage(share.project, input);
  if (misplaced) return misplaced;
  if (input.snapshotId) {
    const snapshots = await store.snapshots(share.id);
    if (!snapshots.some((row) => row.item.id === input.snapshotId)) {
      return fail(422, "unknown-snapshot");
    }
  }
  if (crop) {
    if (crop.length > SHARE_LIMITS.blobBytes.crop) return fail(413, "too-large");
    if (!sniffImageType(crop)) return fail(415, "not-an-image");
  }
  const existing = await store.comments(share.id);
  if (existing.length >= SHARE_LIMITS.comments) return fail(413, "share-full");
  const { clientInfo, ...fields } = input;
  const comment: SharedComment = { ...fields, status: "active", createdAt: now, updatedAt: now };
  const editKey = createSecret();
  const keyHash = hashSecret(editKey);
  if (!crop) {
    // Without a crop there's nothing to wait for: the row is visible as soon as it's claimed.
    const claimed = await claimCommentId(
      services,
      share,
      comment,
      undefined,
      keyHash,
      now,
      clientInfo,
    );
    return claimed.ok ? ok({ ...comment, editKey }) : claimed;
  }
  // With a crop, the row is claimed pending under a random nonce and its crop goes to a key
  // only this claim uses. Confirming and cleaning up are conditional on the nonce, so an
  // upload that outlives its claim (reclaimed or expired) can never confirm, overwrite or
  // delete anyone else's comment or crop.
  const nonce = randomUUID();
  const cropKey = `crop:${comment.id}:${nonce}`;
  const claim = { claim: nonce, cropKey };
  const claimed = await claimCommentId(services, share, comment, claim, keyHash, now, clientInfo);
  if (!claimed.ok) return claimed;
  const undo = async () => {
    await store.deleteClaim(share.id, comment.id, nonce);
    await discardBlob(services, share, cropKey);
  };
  const stored = await storeBlob(
    services,
    share,
    cropKey,
    crop,
    AbortSignal.timeout(CROP_UPLOAD_MS),
  ).catch(async (error: unknown) => {
    await undo();
    throw error;
  });
  if (!stored.ok) {
    // Nothing of this claim stays behind: a retry gets the same real error (such as share-full).
    await undo();
    return stored;
  }
  // Paused or closed while the crop uploaded: the comment never shows, and the client keeps it.
  const confirmed = await whileOpen(store, share, now, (locked) =>
    locked.confirmComment(share.id, comment.id, nonce),
  );
  if (!confirmed.ok) {
    await undo();
    return confirmed;
  }
  if (!confirmed.value) {
    // The claim was reclaimed or expired while uploading: never report success for it.
    // The client keeps its draft; its retry is confirmed elsewhere (409 exists) or claims anew.
    await discardBlob(services, share, cropKey);
    return fail(409, "pending");
  }
  return ok({ ...comment, editKey });
}

/**
 * A client changes the words of a comment they posted (4.12), with the edit
 * key its post gave back (`editKey`). Refused once the review window is over
 * (403 review-closed) or while comments are paused (403 comments-paused);
 * 404 for an unknown comment, someone else's and any wrong or missing key
 * alike, so nothing about the comment shows; 409 locked once the team has
 * resolved it. The pin, crop and snapshot never change.
 */
export async function editClientComment(
  { store }: ShareServices,
  share: ShareRecord,
  commentId: string,
  editKey: string | null,
  body: string,
  now: number,
): Promise<Outcome<SharedComment>> {
  const closed = closedTo(share, now);
  if (closed) return closed;
  if (!editKey || !isSecretShape(editKey)) return fail(404, "not-found");
  const written = await whileOpen(store, share, now, (locked) =>
    locked.editClientComment(share.id, commentId, hashSecret(editKey), body, now),
  );
  if (!written.ok) return written;
  const edited = written.value;
  if (edited === "missing") return fail(404, "not-found");
  if (edited === "locked") return fail(409, "locked");
  return ok(edited);
}

/** Each answer of `ShareStore.addClientReply` but `added`, as the route says it. */
const REPLY_REFUSALS: Record<Exclude<ClientReplyOutcome, "added">, Failure> = {
  exists: fail(409, "exists"),
  locked: fail(409, "locked"),
  missing: fail(404, "not-found"),
  full: fail(413, "share-full"),
};

/**
 * A client's reply to a comment of the link, timestamped by the server
 * (4.2). Only under a visible comment the team hasn't resolved (D4; 409
 * locked otherwise, and 404 for an unknown comment or one still being
 * posted), while the link holds fewer than 5000 replies and the comment
 * fewer than 200, the team's included (D22; 413 share-full). Refused once
 * the review window is over (D3) and while comments are paused (403
 * comments-paused). An id that's taken is 409 exists: an earlier try got
 * through. The reply never reopens its comment (D5).
 */
export async function addClientReply(
  { store }: ShareServices,
  share: ShareRecord,
  input: ClientReplyInput,
  now: number,
): Promise<Outcome<SharedReply>> {
  const closed = closedTo(share, now);
  if (closed) return closed;
  const { clientInfo, ...fields } = input;
  const reply: SharedReply = { ...fields, createdAt: now };
  const caps = { link: SHARE_LIMITS.replies, comment: SHARE_LIMITS.repliesPerComment };
  const added = await whileOpen(store, share, now, (locked) =>
    locked.addClientReply(share.id, reply, caps, clientInfo),
  );
  if (!added.ok) return added;
  return added.value === "added" ? ok(reply) : REPLY_REFUSALS[added.value];
}

/** Each refusal of `ShareStore.setClientReaction`, as the route says it. */
const REACTION_REFUSALS: Partial<Record<ClientReactionOutcome, Failure>> = {
  missing: fail(404, "not-found"),
  locked: fail(409, "locked"),
  full: fail(413, "share-full"),
};

/**
 * A guest puts their `reaction` on a comment of the link or one of its replies (`on`), or takes
 * it back, as `actor`: their key on the link, and the name they give (trimmed as names are; blank
 * is none). Only while the link takes comments (403 `review-closed`, `comments-paused` or
 * `signed-off`), on a visible comment or a reply under it (404), whose comment the team hasn't
 * resolved (409 `locked`), while the link holds fewer than 10,000 reactions (413 `share-full`).
 * Answers the target's reactions as the guest sees them now, `{}` for none. Never emails anyone.
 * Its transaction runs once more when Postgres aborts it to break a deadlock with an owner push
 * deleting the target's comment with its replies (it locks the comment, the push the reply);
 * the write is the same either way.
 */
export async function setClientReaction(
  { store }: ShareServices,
  share: ShareRecord,
  target: LinkReactionTarget,
  reaction: ReactionId,
  on: boolean,
  actor: { key: string; name?: string },
  now: number,
): Promise<Outcome<Reactions>> {
  const closed = closedTo(share, now);
  if (closed) return closed;
  const reactor = { key: actor.key, name: capName(actor.name ?? "") || null };
  const written = await retryOnceOnDeadlock(() =>
    whileOpen(store, share, now, (locked) =>
      locked.setClientReaction(
        share.id,
        target,
        reaction,
        reactor,
        on,
        SHARE_LIMITS.reactions,
        now,
      ),
    ),
  );
  if (!written.ok) return written;
  const refused = REACTION_REFUSALS[written.value];
  if (refused) return refused;
  const reactions = await store.reactions(share.id, actor.key);
  return ok(reactions.get(linkTargetKey(target)) ?? {});
}

/**
 * Captures the shared project's own address (never one the client sends) and
 * adds it as a snapshot every viewer of the share can comment on. Refused once
 * the review window is over and while comments are paused. A pause during the
 * capture refuses it too; a window that ends meanwhile doesn't, since the
 * check keeps the request's start time. A partial capture is stored like any
 * other; only the answer says it's partial.
 */
export async function captureForClient(
  services: ShareServices,
  share: ShareRecord,
  width: number,
  capture: (url: URL, width: number) => Promise<CapturedImage>,
  now: number,
): Promise<Outcome<CapturedSnapshot>> {
  const closed = closedTo(share, now);
  if (closed) return closed;
  const { source } = share.project;
  if (source.kind !== "url") return fail(422, "not-a-website");
  if ((await services.store.snapshots(share.id)).length >= SHARE_LIMITS.snapshots) {
    return fail(413, "share-full");
  }
  const image = await capture(new URL(source.url), width);
  const snapshot: SharedSnapshot = {
    id: randomUUID(),
    width: image.width,
    height: image.height,
    createdAt: now,
    sourceUrl: source.url,
    ...(image.scale < 1 ? { scale: image.scale } : {}),
  };
  // Like a comment's crop: the row goes in pending (invisible) first, so cleanup counts the
  // image as referenced from the moment it's stored, and it's confirmed once the image is in.
  // The id is fresh, so the row and the key are this request's alone.
  const { store } = services;
  const key = `snapshot:${snapshot.id}`;
  await store.insertPendingSnapshot(share.id, snapshot);
  const undo = async () => {
    await store.deleteSnapshots(share.id, [snapshot.id]);
    await discardBlob(services, share, key);
  };
  const stored = await storeBlob(services, share, key, image.body).catch(async (error: unknown) => {
    await undo();
    throw error;
  });
  if (!stored.ok) {
    await undo();
    return stored;
  }
  const confirmed = await whileOpen(store, share, now, (locked) =>
    locked.confirmSnapshot(share.id, snapshot.id),
  );
  if (!confirmed.ok) {
    await undo();
    return confirmed;
  }
  if (!confirmed.value) {
    // Expired while storing (it outlived its route): never report a snapshot that isn't there.
    await undo();
    throw new Error("The snapshot expired before its image was stored.");
  }
  return ok(image.partial ? { ...snapshot, partial: true } : snapshot);
}

/** What a guest's Finish answers: the sign-off, and whether it's new (201) or a retry's (200). */
export interface SignedOff {
  status: 200 | 201;
  signOff: ClientSignOff;
}

/** A Finish refused because the link is signed off already: its open sign-off, when it has one. */
export interface SignOffTaken {
  ok: false;
  status: 409;
  error: "signed-off";
  signOff: ClientSignOff | null;
}

/**
 * A guest finishes the review (client sign-off, D18-D21): only on a
 * workspace's link (404 on an anonymous one, which has no team to tell), at
 * any time it opens without an open sign-off, after the window and while
 * paused included (D19). 201 with the new sign-off; 200 when `input.id` is
 * already this link's open sign-off (a retry of the same press, D38); 409
 * `signed-off` otherwise, with the link's open sign-off. The link then
 * refuses every guest's write until the team reopens it.
 */
export async function signOffReview(
  { store }: ShareServices,
  share: ShareRecord,
  input: SignOffInput,
  now: number,
): Promise<{ ok: true; value: SignedOff } | SignOffTaken | Failure> {
  if (!share.workspaceId) return fail(404, "not-found");
  const outcome = await store.signOff(share.id, input, now);
  if (outcome.kind === "missing") return fail(404, "not-found");
  if (outcome.kind === "taken") {
    const current = outcome.signOff ? clientSignOff(outcome.signOff) : null;
    return { ok: false, status: 409, error: "signed-off", signOff: current };
  }
  const status = outcome.kind === "added" ? 201 : 200;
  return ok({ status, signOff: clientSignOff(outcome.signOff) });
}
