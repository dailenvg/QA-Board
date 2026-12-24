import { captureFailed } from "../capture/messages";
import { sentPart } from "../client-info/schema";
import { isCaptureErrorCode } from "../capture/types";
import { CROP_ATTEMPTS, cropBackoff, wait } from "../crop/crop-retry";
import { extensionFor } from "../export/paths";
import { ticketOutcome, type LiveTicketOutcome } from "../live/live-outcome";
import { REACTION_ERROR, REACTION_UNSAID } from "../reactions/reaction-errors";
import type { ReactionId } from "../reactions/reaction-set";
import { emitSquiggy, ownReactionEvent } from "../squiggy/events";
import { cleanName, type ReactionTarget } from "../store/actions";
import type { Result } from "../store/store";
import type { Comment, Reply } from "../store/types";
import type { ClientComment, PostedComment, SharedReply } from "../share/types";
import {
  NOT_SENT as NOT_SENT_DEFAULT,
  OWNER_ONLY,
  REPLY_NOT_SENT,
  type CaptureOutcome,
  type EditOutcome,
  type NewComment,
  type NewReply,
  type ReadyCrop,
  type ViewerBackend,
} from "../viewer-backend/backend";
import { clientApi, type ApiResult } from "./api";
import { SHARED_PROJECT_ID, takesReactions, toReply, type ClientStore } from "./client-store";
import { createReactionQueue, type ReactionSent } from "./reaction-queue";
import type { ServerBlobs } from "./server-blobs";
import { isPasswordRequired, isPaused } from "./unlock";

const GONE = "This link no longer works. Ask the project owner for a new one.";
const NOT_SENT: Record<number, string> = {
  0: "Your comment wasn't sent: Squint couldn't reach the server. Check your connection, then retry.",
  429: "Your comment wasn't sent: too many comments in a short time. Wait a moment, then retry.",
};
/** 413 on a comment: the share holds its maximum of comments, or its 40 MB of images. */
const SHARE_FULL =
  "Your comment wasn't sent: this review is out of space for new comments. Ask the project owner to make room, then retry.";
/** 413 on a capture: the share holds its maximum of snapshots, or its 40 MB of images. */
const SNAPSHOTS_FULL =
  "This review is out of space for new snapshots. Comment on the current snapshot, or ask the project owner to make room.";
/** 409 pending: the same comment is still being saved by an earlier try. */
const STILL_SENDING =
  "Your comment isn't posted yet: an earlier try is still being saved. Wait two minutes, then retry. It won't post twice.";
/** 422 unknown-page: the owner removed the page while the comment was being written. */
const PAGE_GONE =
  "Your comment wasn't sent: its page was removed from this review. Copy your text, then reload the page.";
/** 403 review-closed: the share's review window is over. */
const REVIEW_CLOSED =
  "Your comment wasn't sent: the review window has closed. Copy your text to keep it.";
const CAPTURE_CLOSED = "The review window has closed, so new snapshots can't be taken.";
/** 403 comments-paused: the team has paused comments on the link. */
const COMMENTS_PAUSED = "Your comment wasn't sent: comments are paused. Copy your text to keep it.";
const CAPTURE_PAUSED = "Comments are paused, so new snapshots can't be taken.";
/** 403 signed-off: a guest has finished the review. */
const SIGNED_OFF = "Your comment wasn't sent: this review is finished. Copy your text to keep it.";
const CAPTURE_SIGNED_OFF = "This review is finished, so new snapshots can't be taken.";
/** 401 password-required: the link's password changed, or the guest pass ran out. */
const LOCKED = "Your comment wasn't sent: this link needs its password again. Your text is kept.";
/**
 * W20 (guest): 422 `live-off`, a comment placed on the live site once the link no longer takes
 * them (D43). No reason (D41); the composer keeps the text to copy (W54).
 */
const LIVE_OFF =
  "Your comment wasn't sent: the live site isn't available right now. Copy your text to keep it.";
const CAPTURE_LOCKED = "This link needs its password again before a new snapshot can be taken.";

/** A client's edit of their own comment (4.12), by what the server answered. */
const EDIT_LOCKED =
  "The team resolved this comment while you were editing, so it can't be edited now. Your text is still here to copy.";
const EDIT_CLOSED =
  "The review window has closed, so comments can't be edited now. Your text is still here to copy.";
const EDIT_PAUSED =
  "Comments are paused, so you can't edit yours now. Your text is still here to copy.";
const EDIT_SIGNED_OFF =
  "This review is finished, so you can't edit comments now. Your text is still here to copy.";
/** 404: the team deleted it, or this browser's key no longer matches; they answer the same. */
const EDIT_GONE = "This comment can't be edited any more.";
const EDIT_TOO_MANY = "You've made a lot of edits in a short time. Try again in a minute.";
const EDIT_OFFLINE = "Couldn't reach Squint. Check your connection and try again.";
const EDIT_FAILED = "Couldn't save your edit. Try again in a moment.";

/**
 * A client's reply, by what the server answered. Each keeps the words in the
 * box: those that can't go through say to copy them, the others to send again.
 */
const REPLY_CLOSED =
  "Your reply wasn't sent: the review window has closed. Copy your text to keep it.";
const REPLY_PAUSED = "Your reply wasn't sent: comments are paused. Copy your text to keep it.";
const REPLY_SIGNED_OFF =
  "Your reply wasn't sent: this review is finished. Copy your text to keep it.";
const REPLY_RESOLVED =
  "Your reply wasn't sent: the team resolved this comment. Copy your text to keep it.";
const REPLY_DELETED =
  "Your reply wasn't sent: this comment was deleted. Copy your text to keep it.";
const REPLY_LOCKED =
  "Your reply wasn't sent: this link needs its password again. Your text is kept.";
/** No answer, or too many replies from this address: sending again later goes through. */
const REPLY_NOT_SENT_BY_STATUS: Record<number, string> = {
  0: "Your reply wasn't sent: Squint couldn't reach the server. Check your connection, then retry.",
  429: "Your reply wasn't sent: too many replies in a short time. Wait a moment, then retry.",
};
const REPLIES_FULL =
  "Your reply wasn't sent: this review is out of space for replies. Ask the project owner to make room, then retry.";

interface ClientBackendOptions {
  token: string;
  store: ClientStore;
  blobs: ServerBlobs;
}

const ownerOnly = () => ({ ok: false as const, error: OWNER_ONLY });

/**
 * The multipart post: the comment as JSON, with the browser's details but
 * not its user agent (the server records the request's), and the screenshot.
 */
function commentForm(comment: Comment, crop: ReadyCrop | null): FormData {
  const { id, x, y, body, author, snapshotId, pageId, live, priority, clientInfo } = comment;
  const form = new FormData();
  form.set(
    "comment",
    JSON.stringify({
      id,
      x,
      y,
      body,
      author,
      ...(snapshotId ? { snapshotId } : {}),
      ...(pageId ? { pageId } : {}),
      ...(live ? { live } : {}),
      ...(priority ? { priority } : {}),
      ...(crop ? { crop: { rect: crop.rect } } : {}),
      ...(clientInfo ? { clientInfo: sentPart(clientInfo) } : {}),
    }),
  );
  if (crop) form.set("crop", crop.blob, `crop.${extensionFor(crop.blob.type)}`);
  return form;
}

type PostResult = ApiResult<PostedComment>;
type Refused<T> = Extract<ApiResult<T>, { ok: false }>;

/** The server refused the picture itself: sending it again won't help, so the comment goes without it. */
function cropRefused(result: PostResult): boolean {
  if (result.ok) return false;
  if (result.status === 413) return result.error !== "share-full";
  return result.status === 415 || result.error === "crop-mismatch";
}

/** No answer, a timeout or a server error: the same picture may go through on another try. */
function transient(result: PostResult): boolean {
  return !result.ok && (result.status === 0 || result.status === 408 || result.status >= 500);
}

/**
 * Sends the comment with its screenshot, up to `CROP_ATTEMPTS` times with a
 * short backoff while the failure looks temporary. Every try has the same id,
 * so one that got through answers 409 exists rather than posting twice. Null
 * when the screenshot couldn't be uploaded: the caller posts without it.
 */
async function postWithCrop(
  post: (form: FormData) => Promise<PostResult>,
  comment: Comment,
  crop: ReadyCrop,
): Promise<PostResult | null> {
  for (let attempt = 0; attempt < CROP_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await wait(cropBackoff(attempt));
    const result = await post(commentForm(comment, crop));
    if (cropRefused(result)) return null;
    if (!transient(result)) return result;
  }
  return null;
}

/**
 * The comment as this browser shows it once accepted: a client's comment
 * without its screenshot is marked so, as the server marks it on every read.
 */
function asPosted(posted: PostedComment, crop: ReadyCrop | null): ClientComment {
  const { editKey: _key, ...comment } = posted;
  return crop ? comment : { ...comment, screenshotPending: true };
}

/** The comment as the link now shows it: with its crop, or marked pending, when it says so. */
function shownAs(store: ClientStore, comment: Comment): Comment {
  const shown = store.getSnapshot().view.comments.find((entry) => entry.id === comment.id);
  if (shown?.crop) {
    return { ...comment, crop: { blobKey: `crop:${comment.id}`, ...shown.crop } };
  }
  return shown?.screenshotPending ? { ...comment, screenshotPending: true } : comment;
}

/**
 * `backend` as the link stands: reacting while it takes comments (`open`), read-only bars once
 * its window closed, its comments were paused or its review finished (U6).
 */
export function reactingWhile(backend: ViewerBackend, open: boolean): ViewerBackend {
  return backend.canReact === open ? backend : { ...backend, canReact: open };
}

/**
 * A shared link's viewer: comments and snapshots go to the server. A comment
 * counts as posted only once the server has it; until then the composer keeps
 * the text, and sending again reuses the same id, so it can't post twice.
 */
export function createClientBackend({ token, store, blobs }: ClientBackendOptions): ViewerBackend {
  const api = clientApi(token);

  /** Reads the link again, so a comment resolved or deleted by the team shows so. */
  const refresh = async () => {
    const read = store.beginViewRead();
    const view = await api.view();
    if (view.ok) store.setView(view.value, read);
    else if (view.status === 404) store.markGone(isPaused(view));
  };

  const refused = (error: string, final: boolean): EditOutcome => ({ ok: false, error, final });

  /** Refused for paused comments: closed here at once, and the link read again to say how it stands. */
  const pausedHere = () => {
    store.markCommentsPaused();
    void refresh();
  };

  /** Refused for a finished review: closed here at once, and read again to learn who finished it. */
  const signedOffHere = () => {
    store.markSignedOff();
    void refresh();
  };

  /**
   * Why a reply wasn't sent. A comment resolved or deleted meanwhile isn't
   * read again here: the box keeps the words to copy until the next refresh
   * moves the comment on. A 404 from a link that's gone says so instead.
   */
  const replyRefusal = async (result: Refused<SharedReply>): Promise<string> => {
    if (result.status === 404) {
      const view = isPaused(result) ? result : await api.view();
      if (view.ok || view.status !== 404) return REPLY_DELETED;
      store.markGone(isPaused(view));
      return GONE;
    }
    if (isPasswordRequired(result)) {
      store.markLocked();
      return REPLY_LOCKED;
    }
    if (result.error === "review-closed") {
      store.markReviewClosed();
      return REPLY_CLOSED;
    }
    if (result.error === "comments-paused") {
      pausedHere();
      return REPLY_PAUSED;
    }
    if (result.error === "signed-off") {
      signedOffHere();
      return REPLY_SIGNED_OFF;
    }
    if (result.status === 409 && result.error === "locked") return REPLY_RESOLVED;
    if (result.error === "share-full") return REPLIES_FULL;
    return REPLY_NOT_SENT_BY_STATUS[result.status] ?? REPLY_NOT_SENT;
  };

  /**
   * Counts an earlier try that got through (409 exists) as sent: the link's
   * copy is read again, so the reply shows as the server stamped it.
   */
  const alreadySent = async (input: NewReply, body: string, author: string): Promise<Reply> => {
    await refresh();
    const shown = store.getSnapshot().view.replies.find((reply) => reply.id === input.id);
    const { id, commentId } = input;
    return toReply(shown ?? { id, commentId, body, author, createdAt: Date.now() });
  };

  /**
   * Why a guest's reaction wasn't taken (§4.4, U13), closing the link here when the answer says
   * it's closed, as comments do. A 401 says nothing: the password screen takes over (W20).
   */
  const guestRefusal = (
    result: Refused<unknown>,
    target: ReactionTarget,
    on: boolean,
  ): ReactionSent => {
    const stop = (error: string): ReactionSent => ({ ok: false, error, closesLink: true });
    const fail = (error: string): ReactionSent => ({ ok: false, error, closesLink: false });
    if (isPasswordRequired(result)) {
      store.markLocked();
      return stop(REACTION_UNSAID);
    }
    if (isPaused(result)) {
      store.markGone(true);
      return stop(REACTION_UNSAID);
    }
    if (result.error === "review-closed") {
      store.markReviewClosed();
      return stop(REACTION_ERROR.closed);
    }
    if (result.error === "comments-paused") {
      pausedHere();
      return stop(REACTION_ERROR.paused);
    }
    if (result.error === "signed-off") {
      signedOffHere();
      return stop(REACTION_ERROR.signedOff);
    }
    // Resolved meanwhile, or gone: the link read again shows it so.
    if (result.status === 409 && result.error === "locked") {
      void refresh();
      return fail(REACTION_ERROR.locked);
    }
    if (result.status === 404) {
      void refresh();
      return fail(REACTION_ERROR.missing(target.replyId !== undefined));
    }
    if (result.status === 413) return fail(REACTION_ERROR.full);
    if (result.status === 429) return fail(REACTION_ERROR.rateLimited);
    if (result.status === 0 || result.status >= 500) return fail(REACTION_ERROR.network(on));
    return fail(REACTION_ERROR.unavailable);
  };

  /** One request for the guest's reaction, under the name they review by, if they gave one. */
  const sendReaction = async (
    target: ReactionTarget,
    reaction: ReactionId,
    on: boolean,
  ): Promise<ReactionSent> => {
    const result = await api.setReaction(target, reaction, on, store.getSnapshot().authorName);
    if (!result.ok) return guestRefusal(result, target, on);
    if (result.value) store.setReactions(target, result.value.reactions);
    else store.dropOwnReaction(target, reaction);
    return { ok: true };
  };

  const reactionQueue = createReactionQueue({
    held: store.reactionHeld,
    intend: store.intendReaction,
    settle: store.settleReaction,
    open: () => takesReactions(store.getSnapshot()),
    send: sendReaction,
    changed: (reaction, held) => emitSquiggy(ownReactionEvent(reaction, held)),
  });

  /**
   * A refused ticket, unless the link no longer offers the live site at all: read again, a
   * view without `live` makes it `off`, so a session already showing falls back silently (F8)
   * rather than saying the connection ended (W21).
   */
  const refusedTicket = async (
    outcome: LiveTicketOutcome,
    signal: AbortSignal,
  ): Promise<LiveTicketOutcome | null> => {
    if (outcome.kind !== "refused" || outcome.reason !== "unavailable") return outcome;
    await refresh();
    if (signal.aborted) return null;
    return store.getSnapshot().view.live ? outcome : { kind: "refused", reason: "off" };
  };

  /**
   * Asks the link for a live website session (`POST /api/s/<token>/live`), with the guest pass
   * the browser sends. A link that's gone or locked says so, as every guest call does, and
   * the stage stays on the snapshot. Its reasons come collapsed (D41).
   */
  const liveTicket = async (signal: AbortSignal): Promise<LiveTicketOutcome | null> => {
    const result = await api.live(signal);
    if (signal.aborted) return null;
    if (result.ok) return refusedTicket(ticketOutcome(result.value), signal);
    if (result.status === 0) return { kind: "failed", failure: "offline" };
    if (result.status === 429) return { kind: "failed", failure: "rate-limited" };
    if (result.status === 404) store.markGone(isPaused(result));
    else if (isPasswordRequired(result)) store.markLocked();
    else return { kind: "failed", failure: "failed" };
    return { kind: "refused", reason: "unavailable" };
  };

  const backend: ViewerBackend = {
    role: "client",
    async addComment(input: NewComment, crop): Promise<Result<Comment>> {
      const now = Date.now();
      const comment: Comment = {
        id: input.id,
        projectId: SHARED_PROJECT_ID,
        x: input.x,
        y: input.y,
        body: input.body.trim(),
        author: cleanName(input.author),
        status: "active",
        createdAt: now,
        updatedAt: now,
        ...(input.snapshotId ? { snapshotId: input.snapshotId } : {}),
        ...(input.pageId ? { pageId: input.pageId } : {}),
        ...(input.live ? { live: input.live } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.clientInfo ? { clientInfo: input.clientInfo } : {}),
      };
      // The screenshot is uploaded with the comment; once it can't be, the comment goes without it.
      const withCrop = crop ? await postWithCrop(api.addComment, comment, crop) : null;
      const sent = withCrop ? crop : null;
      const result = withCrop ?? (await api.addComment(commentForm(comment, null)));
      // 409 pending: an earlier try of this comment is still being saved (or died mid-way
      // and is reclaimable a minute later). Not delivered yet: keep the draft, try again.
      if (!result.ok && result.status === 409 && result.error === "pending") {
        return { ok: false, error: STILL_SENDING };
      }
      // 409 exists: the comment is visible, so an earlier try got through even though its
      // answer didn't arrive. Counting it as sent can't lose it or post it twice.
      if (result.ok) {
        // The key stays out of the view: it's only kept in this browser's storage.
        store.addComment(asPosted(result.value, sent), result.value.editKey);
        if (!sent) return { ok: true, value: { ...comment, screenshotPending: true } };
        blobs.hold(`crop:${comment.id}`, sent.blob);
        const cropped = { blobKey: `crop:${comment.id}`, rect: sent.rect };
        return { ok: true, value: { ...comment, crop: cropped } };
      }
      if (result.status === 409) {
        // Whichever try got through may or may not have carried the picture: the link's own
        // copy says (nothing, if it couldn't be read), and its thumbnail comes from there.
        const read = store.beginViewRead();
        const view = await api.view();
        if (view.ok) store.setView(view.value, read);
        return { ok: true, value: shownAs(store, comment) };
      }
      if (result.status === 404) {
        store.markGone(isPaused(result));
        return { ok: false, error: GONE };
      }
      if (isPasswordRequired(result)) {
        store.markLocked();
        return { ok: false, error: LOCKED };
      }
      if (result.error === "review-closed") {
        store.markReviewClosed();
        return { ok: false, error: REVIEW_CLOSED };
      }
      if (result.error === "comments-paused") {
        pausedHere();
        return { ok: false, error: COMMENTS_PAUSED };
      }
      if (result.error === "signed-off") {
        signedOffHere();
        return { ok: false, error: SIGNED_OFF };
      }
      if (result.error === "share-full") return { ok: false, error: SHARE_FULL };
      if (result.error === "unknown-page") return { ok: false, error: PAGE_GONE };
      if (result.status === 422 && result.error === "live-off") {
        // Read again, so the stage learns the link no longer offers the live site.
        void refresh();
        return { ok: false, error: LIVE_OFF, liveOff: true };
      }
      return { ok: false, error: NOT_SENT[result.status] ?? NOT_SENT_DEFAULT };
    },
    setAuthorName: (name) => store.setAuthorName(cleanName(name)),
    setCommentStatus: ownerOnly,
    setCommentPriority: ownerOnly,
    setCommentAssignee: () => Promise.resolve(ownerOnly()),
    editComment: ownerOnly,
    setCommentTeamOnly: () => Promise.resolve(ownerOnly()),
    // Guests never move pins, not even their own (D41).
    moveComment: () => Promise.resolve(ownerOnly()),
    placeCommentAgain: () => Promise.resolve(ownerOnly()),
    /**
     * Only with the key this browser got when posting it. A refusal for good
     * reads the link again, which the open editor outlasts (its card stays
     * until it closes), so closing it shows the comment as it now is.
     */
    async editOwnComment(id, body): Promise<EditOutcome> {
      const key = store.editKeyOf(id);
      if (!key) return refused(EDIT_GONE, true);
      const words = body.trim();
      const current = store.getSnapshot().view.comments.find((comment) => comment.id === id);
      if (current?.body === words) return { ok: true, unchanged: true };
      const result = await api.editComment(id, words, key);
      if (result.ok) {
        store.replaceComment(result.value);
        return { ok: true };
      }
      // Awaited: once the editor offers Close, the list already knows the comment left the
      // tab, so closing it moves focus on instead of to a card that then disappears.
      if (result.status === 409 && result.error === "locked") {
        await refresh();
        return refused(EDIT_LOCKED, true);
      }
      if (result.error === "review-closed") {
        store.markReviewClosed();
        return refused(EDIT_CLOSED, true);
      }
      if (result.error === "comments-paused") {
        pausedHere();
        return refused(EDIT_PAUSED, true);
      }
      if (result.error === "signed-off") {
        signedOffHere();
        return refused(EDIT_SIGNED_OFF, true);
      }
      if (result.status === 404) {
        await refresh();
        return refused(EDIT_GONE, true);
      }
      if (isPasswordRequired(result)) {
        store.markLocked();
        return refused(EDIT_FAILED, false);
      }
      if (result.status === 429) return refused(EDIT_TOO_MANY, false);
      return refused(result.status === 0 ? EDIT_OFFLINE : EDIT_FAILED, false);
    },
    deleteComment: ownerOnly,
    restoreComment: ownerOnly,
    /**
     * A guest's reply counts as sent only once the server has it; until then
     * the box keeps the words, and sending again reuses the same id, so it
     * can't post twice. Their browser's details go without the user agent,
     * which the server reads from the request. They never change or delete
     * a reply (D2).
     */
    async addReply(input): Promise<Result<Reply>> {
      const body = input.body.trim();
      const author = cleanName(input.author);
      const result = await api.addReply(input.commentId, {
        id: input.id,
        body,
        author,
        ...(input.clientInfo ? { clientInfo: sentPart(input.clientInfo) } : {}),
      });
      if (result.ok) {
        store.addReply(result.value);
        return { ok: true, value: toReply(result.value) };
      }
      if (result.status === 409 && result.error === "exists") {
        return { ok: true, value: await alreadySent(input, body, author) };
      }
      return { ok: false, error: await replyRefusal(result) };
    },
    editReply: ownerOnly,
    setReplyTeamOnly: () => Promise.resolve(ownerOnly()),
    deleteReply: ownerOnly,
    restoreReply: ownerOnly,
    // While the link takes comments; `reactingWhile` turns it off once it doesn't (U6).
    canReact: true,
    setReaction: reactionQueue.toggle,
    replaceWithImage: () => Promise.resolve(ownerOnly()),
    liveTicket: (_projectId, signal) => liveTicket(signal),
    async captureSnapshot(_projectId, _url, width, signal): Promise<CaptureOutcome | null> {
      const result = await api.capture(width, signal);
      if (signal.aborted) return null;
      if (result.ok) {
        const { partial, ...shared } = result.value;
        store.addSnapshot(shared);
        return {
          ok: true,
          snapshot: { ...shared, projectId: SHARED_PROJECT_ID, blobKey: `snapshot:${shared.id}` },
          ...(partial ? { partial } : {}),
        };
      }
      if (result.status === 404) {
        store.markGone(isPaused(result));
        return { ok: false, message: GONE };
      }
      if (isPasswordRequired(result)) {
        store.markLocked();
        return { ok: false, message: CAPTURE_LOCKED };
      }
      if (result.error === "review-closed") {
        store.markReviewClosed();
        return { ok: false, message: CAPTURE_CLOSED };
      }
      if (result.error === "comments-paused") {
        pausedHere();
        return { ok: false, message: CAPTURE_PAUSED };
      }
      if (result.error === "signed-off") {
        signedOffHere();
        return { ok: false, message: CAPTURE_SIGNED_OFF };
      }
      if (result.error === "share-full") return { ok: false, message: SNAPSHOTS_FULL };
      const code = isCaptureErrorCode(result.error)
        ? result.error
        : result.status === 0
          ? "offline"
          : "failed";
      return captureFailed(code);
    },
  };
  // Finish review waits while a comment or reply is on its way, so it never closes the link on one.
  return {
    ...backend,
    addComment: (input, crop) => store.trackPost(backend.addComment(input, crop)),
    addReply: (input) => store.trackPost(backend.addReply(input)),
  };
}
