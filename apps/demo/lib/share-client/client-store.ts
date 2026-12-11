import { cropBlobKey, snapshotBlobKey } from "../blob-store/keys";
import { toggleIn } from "../reactions/aggregate";
import { reactionKey, reactionTargetKey } from "../reactions/reaction-key";
import type { ReactionActor, ReactionId, Reactions } from "../reactions/reaction-set";
import { pageBlobKey } from "../share/keys";
import type {
  ClientComment,
  ClientReply,
  ClientSignOff,
  ClientView,
  SharedComment,
  SharedSnapshot,
  SharedSource,
} from "../share/types";
import type { ReactionTarget } from "../store/actions";
import type { Comment, Project, ProjectSource, Reply, Snapshot, SquintData } from "../store/types";
import type { EditKeyMemory } from "./edit-keys";
import type { SignOffMemory } from "./own-sign-off";
import type { ReviewerNameMemory } from "./reviewer-name";

/** The single project a shared link shows, under a fixed local id. */
export const SHARED_PROJECT_ID = "shared";

/** A guest's reaction toggle the server hasn't settled yet: what they last asked for. */
export interface ReactionIntent {
  target: ReactionTarget;
  reaction: ReactionId;
  on: boolean;
}

/**
 * A guest's reaction the server settled (`on`: whether it holds it now), kept over the view
 * until a view read that began after it arrives (`readsBefore`: the reads begun by then), so
 * an older read landing late can't undo it (R6).
 */
export interface SettledReaction extends ReactionIntent {
  readsBefore: number;
}

export interface ClientState {
  view: ClientView;
  authorName: string | null;
  /** The link stopped working while open (revoked, or paused). */
  gone: boolean;
  /** The link is paused, not gone: its workspace was suspended while it was open. */
  paused: boolean;
  /**
   * The server refused an addition because the review window is over (whatever
   * this clock says), until a refresh brings a new deadline.
   */
  reviewClosed: boolean;
  /**
   * The server refused an addition because comments are paused, until the
   * next view from the server, which then says whether they still are (no
   * clock to disagree with, unlike `reviewClosed`).
   */
  commentsPaused: boolean;
  /**
   * The server refused an addition because a guest has finished the review,
   * until the next view from the server, which says who (W17).
   */
  signedOff: boolean;
  /** When this browser finished the review it shows (`ClientSignOff.at`); null when it didn't. */
  ownSignOffAt: number | null;
  /** Comments and replies on their way to the server: Finish waits for them. */
  posting: number;
  /**
   * The link asked for its password again while open (it was changed, or the
   * guest pass ran out): the review gives way to the password screen.
   */
  locked: boolean;
  /**
   * The comments this browser posted and holds an edit key for (4.12): its
   * own, which it may edit while they're active. Empty until read from
   * storage after the first render, so the server's render matches.
   */
  ownComments: ReadonlySet<string>;
  /**
   * The guest's reaction toggles still on their way, by `reactionKey`: each its latest intent,
   * shown over the view (whatever a refresh brings meanwhile) until the server settles it (R6).
   */
  reactionIntents: ReadonlyMap<string, ReactionIntent>;
  /** The guest's settled reactions, by `reactionKey`, until a newer view says so itself (R6). */
  settledReactions: ReadonlyMap<string, SettledReaction>;
}

export interface ClientStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ClientState;
  /** The state the server rendered with (the link's remembered name included), for hydration. */
  getServerSnapshot: () => ClientState;
  /** Counts a read of the link's view as begun; its ticket goes with the view to `setView`. */
  beginViewRead: () => number;
  /**
   * The server's latest view: it says whether comments are paused. A change
   * to whether the link takes comments (a new deadline, a pause or resume)
   * also clears a closed window's refusal, so the view decides again.
   * `read`: the ticket `beginViewRead` gave when its request began (a read
   * begun now without one); a view read before a reaction settled doesn't
   * replace what the server answered for it.
   */
  setView: (view: ClientView, read?: number) => void;
  /**
   * This browser finished the review: the link now shows it finished, by
   * "you" (`ownSignOffAt`), until a view from the server says otherwise.
   */
  finishReview: (signOff: ClientSignOff) => void;
  /** Another guest finished first (a Finish answered 409): the link shows theirs. */
  showSignOff: (signOff: ClientSignOff) => void;
  /** Reads when this browser finished the review, if it did, from storage. */
  loadOwnSignOff: () => void;
  /** Counts a comment or reply as on its way until `post` settles; resolves with it. */
  trackPost: <T>(post: Promise<T>) => Promise<T>;
  /**
   * A comment the server accepted (ignored if a refresh already brought it),
   * with the key that lets this browser edit it, when the answer carried one.
   */
  addComment: (comment: ClientComment, editKey?: string) => void;
  /** A reply the server accepted (ignored if a refresh already brought it). */
  addReply: (reply: ClientReply) => void;
  /** A comment the server changed (the client's own edit), in place; ignored when it's gone. */
  replaceComment: (comment: SharedComment) => void;
  /** Reads which comments are this browser's own (`ownComments`) from storage. */
  loadOwnComments: () => void;
  /** The edit key this browser holds for a comment, or null. */
  editKeyOf: (commentId: string) => string | null;
  addSnapshot: (snapshot: SharedSnapshot) => void;
  setAuthorName: (name: string) => void;
  /** Without a name for this link, takes the one this browser kept for every link before. */
  carryOverAuthorName: () => void;
  /** The link stopped working; `paused` when the server said so (404 `paused`). */
  markGone: (paused?: boolean) => void;
  markReviewClosed: () => void;
  markCommentsPaused: () => void;
  markSignedOff: () => void;
  markLocked: () => void;
  /**
   * Whether the guest holds `reaction` on the target, as the server last said: its answer to a
   * settled toggle, else the view (pending intents aside).
   */
  reactionHeld: (target: ReactionTarget, reaction: ReactionId) => boolean;
  /** Shows the guest's latest toggle of `reaction` on the target at once, over the view. */
  intendReaction: (intent: ReactionIntent) => void;
  /**
   * The toggle is settled, with the server holding `held`: shown so until a view read begun
   * after now arrives (R6). A rollback is the state from before, so the chip goes back.
   */
  settleReaction: (target: ReactionTarget, reaction: ReactionId, held: boolean) => void;
  /** The target's reactions as the server answered them; ignored when it's not in the view. */
  setReactions: (target: ReactionTarget, reactions: Reactions) => void;
  /** The guest's `reaction` is off the target (a take-back the server had nothing for). */
  dropOwnReaction: (target: ReactionTarget, reaction: ReactionId) => void;
}

interface ClientStoreOptions {
  /** The name remembered for this link, as the server read it from the link's cookie. */
  authorName: string | null;
  names: ReviewerNameMemory;
  /** The link's edit keys in this browser; none kept without it. */
  editKeys?: EditKeyMemory;
  /** When this browser finished the link's review; nothing kept without it. */
  signOffs?: SignOffMemory;
}

/** Keeps no keys: a store without `editKeys` has no comments of its own. */
const NO_EDIT_KEYS: EditKeyMemory = { ids: () => [], keyOf: () => null, save: () => {} };

/** Keeps nothing: a store without `signOffs` never finished a review here. */
const NO_SIGN_OFFS: SignOffMemory = { at: () => null, save: () => {} };

/** The guest as their own reaction shows them until the server's answer names them. */
const YOU: ReactionActor = { name: "", you: true };

/** `reactions` without the field once none are left, as the server sends them. */
const orNone = (reactions: Reactions): Reactions | undefined =>
  Object.keys(reactions).length ? reactions : undefined;

/** A comment or reply with `reactions`, its field dropped for none. */
function withReactions<T extends { reactions?: Reactions }>(item: T, reactions: Reactions): T {
  const { reactions: _previous, ...rest } = item;
  const kept = orNone(reactions);
  return (kept ? { ...rest, reactions: kept } : rest) as T;
}

/** Whether two views agree on whether the link takes comments (deadline, pause, sign-off). */
const sameClosure = (a: ClientView, b: ClientView) =>
  a.reviewEndsAt === b.reviewEndsAt &&
  a.commentsPaused === b.commentsPaused &&
  // A server from before sign-offs (mid-deploy) sends none.
  (a.signOff?.at ?? null) === (b.signOff?.at ?? null);

export function createClientStore(
  initial: ClientView,
  { authorName, names, editKeys = NO_EDIT_KEYS, signOffs = NO_SIGN_OFFS }: ClientStoreOptions,
): ClientStore {
  const rendered: ClientState = {
    view: initial,
    authorName,
    gone: false,
    paused: false,
    reviewClosed: false,
    commentsPaused: false,
    signedOff: false,
    ownSignOffAt: null,
    posting: 0,
    locked: false,
    ownComments: new Set(),
    reactionIntents: new Map(),
    settledReactions: new Map(),
  };
  let state = rendered;
  /** View reads begun so far: each read's ticket, and what a settled reaction compares with. */
  let readsBegun = 0;
  const listeners = new Set<() => void>();
  const set = (change: Partial<ClientState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  /** The target's reactions in the view, changed by `change`; a target not in it is left be. */
  const changeReactions = (
    { commentId, replyId }: ReactionTarget,
    change: (reactions: Reactions | undefined) => Reactions,
  ) => {
    const { view } = state;
    if (replyId === undefined) {
      if (!view.comments.some((comment) => comment.id === commentId)) return;
      const comments = view.comments.map((comment) =>
        comment.id === commentId ? withReactions(comment, change(comment.reactions)) : comment,
      );
      set({ view: { ...view, comments } });
      return;
    }
    const isTarget = (reply: ClientView["replies"][number]) =>
      reply.id === replyId && reply.commentId === commentId;
    if (!view.replies.some(isTarget)) return;
    const replies = view.replies.map((reply) =>
      isTarget(reply) ? withReactions(reply, change(reply.reactions)) : reply,
    );
    set({ view: { ...view, replies } });
  };

  const viewReactions = ({ commentId, replyId }: ReactionTarget): Reactions | undefined =>
    replyId === undefined
      ? state.view.comments.find((comment) => comment.id === commentId)?.reactions
      : state.view.replies.find((reply) => reply.id === replyId && reply.commentId === commentId)
          ?.reactions;

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    getServerSnapshot: () => rendered,
    beginViewRead: () => (readsBegun += 1),
    setView(view, read = (readsBegun += 1)) {
      const settledReactions = new Map(
        [...state.settledReactions].filter(([, settled]) => read <= settled.readsBefore),
      );
      set({
        view,
        commentsPaused: false,
        signedOff: false,
        ...(sameClosure(view, state.view) ? {} : { reviewClosed: false }),
        ...(settledReactions.size === state.settledReactions.size ? {} : { settledReactions }),
      });
    },
    finishReview(signOff) {
      signOffs.save(signOff.at);
      set({ view: { ...state.view, signOff }, ownSignOffAt: signOffs.at() ?? signOff.at });
    },
    showSignOff: (signOff) => set({ view: { ...state.view, signOff } }),
    loadOwnSignOff: () => set({ ownSignOffAt: signOffs.at() }),
    async trackPost(post) {
      set({ posting: state.posting + 1 });
      try {
        return await post;
      } finally {
        set({ posting: state.posting - 1 });
      }
    },
    addComment(comment, editKey) {
      if (editKey) editKeys.save(comment.id, editKey);
      // Only once the key is really kept: with storage blocked, Edit would show and then
      // refuse every save, so the comment stays read-only, as 4b.16 says.
      const kept = editKey !== undefined && editKeys.keyOf(comment.id) === editKey;
      const own = kept ? new Set([...state.ownComments, comment.id]) : state.ownComments;
      if (state.view.comments.some((entry) => entry.id === comment.id)) {
        if (own !== state.ownComments) set({ ownComments: own });
        return;
      }
      set({
        view: { ...state.view, comments: [...state.view.comments, comment] },
        ownComments: own,
      });
    },
    addReply(reply) {
      if (state.view.replies.some((entry) => entry.id === reply.id)) return;
      set({ view: { ...state.view, replies: [...state.view.replies, reply] } });
    },
    replaceComment(comment) {
      const comments = state.view.comments.map((entry) =>
        entry.id === comment.id ? { ...entry, ...comment } : entry,
      );
      set({ view: { ...state.view, comments } });
    },
    loadOwnComments: () => set({ ownComments: new Set(editKeys.ids()) }),
    editKeyOf: (commentId) => editKeys.keyOf(commentId),
    addSnapshot: (snapshot) =>
      set({ view: { ...state.view, snapshots: [...state.view.snapshots, snapshot] } }),
    setAuthorName(name) {
      names.save(name);
      set({ authorName: name });
    },
    carryOverAuthorName() {
      if (state.authorName) return;
      const name = names.carryOver();
      if (name) set({ authorName: name });
    },
    markGone: (paused = false) => set({ gone: true, paused }),
    markReviewClosed: () => set({ reviewClosed: true }),
    markCommentsPaused: () => set({ commentsPaused: true }),
    markSignedOff: () => set({ signedOff: true }),
    markLocked: () => set({ locked: true }),
    reactionHeld: (target, reaction) =>
      state.settledReactions.get(reactionKey(target, reaction))?.on ??
      viewReactions(target)?.[reaction]?.mine === true,
    intendReaction(intent) {
      const intents = new Map(state.reactionIntents);
      intents.set(reactionKey(intent.target, intent.reaction), intent);
      set({ reactionIntents: intents });
    },
    settleReaction(target, reaction, held) {
      const key = reactionKey(target, reaction);
      const intents = new Map(state.reactionIntents);
      intents.delete(key);
      const settled = new Map(state.settledReactions);
      settled.set(key, { target, reaction, on: held, readsBefore: readsBegun });
      set({ reactionIntents: intents, settledReactions: settled });
    },
    setReactions: (target, reactions) => changeReactions(target, () => reactions),
    dropOwnReaction: (target, reaction) =>
      changeReactions(target, (reactions) => toggleIn(reactions, reaction, YOU, false)),
  };
}

/**
 * Whether nothing this browser heard says the link stopped taking reactions: no refusal for a
 * closed window, a pause or a finished review, and no password asked again. The clock's own
 * closing of the window is the viewer's to tell (`useReviewWindow`).
 */
export function takesReactions(state: ClientState): boolean {
  return !(
    state.gone ||
    state.locked ||
    state.reviewClosed ||
    state.commentsPaused ||
    state.signedOff ||
    state.view.commentsPaused ||
    state.view.signOff
  );
}

/**
 * Whether the review takes reactions on the page (U6): as long as it takes comments, so not once
 * finished (this guest's own Finish included), paused, or past its window, by a refusal or by the
 * page's clock (`windowClosed`, from `useReviewWindow`).
 */
export function linkTakesReactions(state: ClientState, windowClosed: boolean): boolean {
  return !windowClosed && takesReactions(state);
}

/**
 * What goes over the view, by target (`reactionTargetKey`): settled reactions, then the pending
 * intents over them, so each comment and reply finds its own at once.
 */
function intentsByTarget(state: ClientState) {
  const byTarget = new Map<string, ReactionIntent[]>();
  for (const intent of [...state.settledReactions.values(), ...state.reactionIntents.values()]) {
    const key = reactionTargetKey(intent.target);
    byTarget.set(key, [...(byTarget.get(key) ?? []), intent]);
  }
  return byTarget;
}

/** A target's reactions as the guest sees them: the view's, with their pending toggles over it. */
function shownReactions(
  reactions: Reactions | undefined,
  intents: readonly ReactionIntent[] | undefined,
): Reactions | undefined {
  if (!intents) return reactions;
  let shown = reactions ?? {};
  for (const { reaction, on } of intents) shown = toggleIn(shown, reaction, YOU, on);
  return orNone(shown);
}

/**
 * A shared comment in the viewer's shape: `mine` when this browser posted it (`ownComments`),
 * its reactions with the guest's pending toggles over them (`intents`).
 */
function toComment(
  comment: ClientComment,
  own: ReadonlySet<string>,
  intents?: readonly ReactionIntent[],
): Comment {
  const { crop, reactions, ...rest } = comment;
  const shown = shownReactions(reactions, intents);
  return {
    ...rest,
    projectId: SHARED_PROJECT_ID,
    ...(crop ? { crop: { blobKey: cropBlobKey(comment.id), ...crop } } : {}),
    ...(own.has(comment.id) ? { mine: true as const } : {}),
    ...(shown ? { reactions: shown } : {}),
  };
}

/**
 * A shared reply in the viewer's shape: guests read every reply, and change none (D2), though
 * they react to it (`intents`, as on comments).
 */
export function toReply(reply: ClientReply, intents?: readonly ReactionIntent[]): Reply {
  const { reactions, ...rest } = reply;
  const shown = shownReactions(reactions, intents);
  return { ...rest, projectId: SHARED_PROJECT_ID, ...(shown ? { reactions: shown } : {}) };
}

function toSnapshot(snapshot: SharedSnapshot): Snapshot {
  return { ...snapshot, projectId: SHARED_PROJECT_ID, blobKey: snapshotBlobKey(snapshot.id) };
}

/** A shared source as the viewer reads it: each page's picture is read through its share key. */
function toSource(source: SharedSource): ProjectSource {
  if (source.kind === "url") return source;
  return {
    ...source,
    pages: source.pages.map((page) => ({ ...page, blobKey: pageBlobKey(page.id, page.rev) })),
  };
}

/** The shared project in the viewer's shape: one project, its snapshots, comments and replies. */
export function toViewerData(state: ClientState): { data: SquintData; project: Project } {
  const { view } = state;
  const intents = intentsByTarget(state);
  const project: Project = {
    id: SHARED_PROJECT_ID,
    folderId: SHARED_PROJECT_ID,
    name: view.project.name,
    source: toSource(view.project.source),
    createdAt: 0,
    updatedAt: 0,
  };
  return {
    project,
    data: {
      version: 3,
      folders: [],
      projects: [project],
      comments: view.comments.map((comment) =>
        toComment(
          comment,
          state.ownComments,
          intents.get(reactionTargetKey({ commentId: comment.id })),
        ),
      ),
      snapshots: view.snapshots.map(toSnapshot),
      replies: view.replies.map((reply) =>
        toReply(
          reply,
          intents.get(reactionTargetKey({ commentId: reply.commentId, replyId: reply.id })),
        ),
      ),
      authorName: state.authorName,
    },
  };
}
