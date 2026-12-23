import type { ClientInfo } from "../client-info/schema";
import type { CommentLive } from "../live/comment-live";
import { pageImageKey } from "../blob-store/keys";
import { emitSquiggy, ownReactionEvent } from "../squiggy/events";
import { cleanLabel } from "./archive";
import { discardWorkspaceBlob, storeWorkspaceBlob } from "../workspace-client/blob-upload";
import { newId } from "./id";
import { fitPicture } from "../image";
import { fitPages, pageByteBudget } from "../page-budget";
import { findPage, MAX_PAGES } from "./pages";
import { storedClientName } from "../share/client-name";
import { inviteResult, type InviteResult, type InvitesSent } from "../share-client/invites";
import {
  extendRefusal,
  passwordRefusal,
  pauseRefusal,
  reopenRefusal,
} from "../workspace-client/mutations";
import { notAllowedMessage, notAllowedPermission } from "../workspace-client/permission-copy";
import type { Extension } from "../share/review-window";
import { call } from "../share-client/api";
import { connectedWorkspaceId, getWorkspacePeople } from "../workspace-client/workspace-store";
import type { ReactionActor, ReactionId } from "../reactions/reaction-set";
import type {
  LinkReviewState,
  ReopenedState,
  SharePasswordState,
  SignOffHistoryEntry,
} from "../workspace/types";
import {
  askContext,
  dispatch,
  dispatchConfirmed,
  getSnapshot,
  ownAvatarSrc,
  refresh,
  requestDirect,
  type Result,
} from "./store";
import type { Action } from "./reducer";
import { commentsFor } from "./selectors";
import type {
  Comment,
  CommentCrop,
  CommentPriority,
  CommentStatus,
  Folder,
  Page,
  PageOrigin,
  PagesSource,
  Project,
  ProjectShare,
  ProjectSource,
  ProjectStage,
  Reply,
  Snapshot,
} from "./types";

const NAME_LIMIT = 80;
/** What couldn't be uploaded: one image (new or replacing a page's), several, or a PDF's pages. */
const SAVE_ERROR = {
  image: "The image couldn't be uploaded. Check your connection and try again.",
  images: "The images couldn't be uploaded. Check your connection and try again.",
  pdf: "The PDF pages couldn't be uploaded. Check your connection and try again.",
} as const;
const PROJECT_GONE = "This project is no longer here. It may have been deleted in another tab.";

/**
 * Applies a change someone made; the workspace saves it in the background. A
 * change refused here (the workspace isn't loaded) tells Squiggy; one the
 * server refuses later is rolled back, and the workspace store tells Squiggy.
 * Undo restores use `dispatch` directly, so they never do.
 */
function commit(action: Action): Result {
  const result = dispatch(action);
  if (!result.ok) emitSquiggy({ type: "save-failed" });
  return result;
}

/** A picture or page that couldn't be uploaded. */
function storageFailed<T>(error: string): Result<T> {
  emitSquiggy({ type: "save-failed" });
  return { ok: false, error };
}

/** A delete that went through: Squiggy is surprised. */
function deleted(item: "project" | "folder" | "comment" | "reply", result: Result): Result {
  if (result.ok) emitSquiggy({ type: "item-deleted", item });
  return result;
}

/** Trims and caps user-entered names. */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, NAME_LIMIT);
}

function withValue<T>(result: Result, value: T): Result<T> {
  return result.ok ? { ok: true, value } : result;
}

/** A new folder, at the top level or inside `parentId`. */
export function createFolder(name: string, parentId: string | null = null): Result<Folder> {
  const folder: Folder = { id: newId(), name: cleanName(name), createdAt: Date.now(), parentId };
  return withValue(commit({ type: "folder/create", folder }), folder);
}

export const renameFolder = (id: string, name: string) =>
  commit({ type: "folder/rename", id, name: cleanName(name) });

/** Moves a folder into `parentId`, or to the top level (null). The reducer refuses cycles. */
export const moveFolder = (id: string, parentId: string | null) =>
  commit({ type: "folder/move", id, parentId });

/**
 * Deletes a folder with everything inside it: its projects go to the
 * workspace's trash, and their share links stop working.
 */
export const deleteFolder = (id: string) =>
  deleted("folder", commit({ type: "folder/delete", id, at: Date.now() }));

interface ProjectInput {
  folderId: string;
  name: string;
  source: ProjectSource;
}

function newProject(input: ProjectInput): Project {
  const now = Date.now();
  return {
    id: newId(),
    folderId: input.folderId,
    name: cleanName(input.name),
    source: input.source,
    createdAt: now,
    updatedAt: now,
  };
}

export function createProject(input: ProjectInput): Result<Project> {
  const project = newProject(input);
  const result = commit({ type: "project/create", project });
  if (result.ok) emitSquiggy({ type: "project-created", projectName: project.name });
  return withValue(result, project);
}

export const renameProject = (id: string, name: string) =>
  commit({ type: "project/rename", id, name: cleanName(name), at: Date.now() });

export const moveProject = (id: string, folderId: string) =>
  commit({ type: "project/move", id, folderId, at: Date.now() });

/** An image chosen in the browser (or a rendered PDF page), already downscaled (`prepareImage`). */
export interface ImageUpload {
  /** The encoded picture (WebP or JPEG), kept as a Blob rather than a data URL to spare memory. */
  blob: Blob;
  fileName: string;
  /** Natural size of the prepared image, in px. */
  width: number;
  height: number;
}

const TOO_MANY_PAGES = `A project holds up to ${MAX_PAGES} pages.`;
const NO_IMAGES = "Choose at least one image.";
/**
 * A picture that can't be stored small enough to share alongside the project's
 * other pages. Said the same way when creating and replacing, where a page
 * can't be removed.
 */
const tooDetailed = (name: string, pages: number) =>
  `${name} is too detailed to store${pages > 1 ? ` as one of ${pages} pages` : ""}. Use a smaller image, then try again.`;

/** A new page for each image, in order, each picture under a key of its own. */
function newPages(images: readonly ImageUpload[]): Page[] {
  return images.map(({ fileName, width, height }) => {
    const id = newId();
    return { id, blobKey: pageImageKey(id), name: fileName, width, height };
  });
}

/** Uploads each page's picture to the project; the keys of those that are in. */
async function uploadPages(
  projectId: string,
  pages: readonly Page[],
  images: readonly ImageUpload[],
): Promise<string[]> {
  const uploaded = await Promise.all(
    pages.map((page, index) => {
      const image = images[index];
      return image
        ? storeWorkspaceBlob(projectId, page.blobKey, image.blob)
        : Promise.resolve({ ok: false });
    }),
  );
  return pages.filter((_page, index) => uploaded[index]?.ok).map((page) => page.blobKey);
}

/**
 * Takes back a page project whose pictures didn't all upload: the ones that
 * did go first, so it holds nothing, then the project itself, for good. That
 * needs no trash switch (`project/abandon`), so a member without one isn't
 * left with an empty project.
 */
async function abandonPagesProject(projectId: string, stored: readonly string[]): Promise<void> {
  await Promise.all(stored.map((key) => discardWorkspaceBlob(projectId, key)));
  await dispatchConfirmed({ type: "project/abandon", id: projectId });
}

/**
 * Creates a page project around the pictures, in order, then uploads them.
 * Each is first fitted to its share of the page budget (`fitPages`), so the
 * project can always be shared; a single image keeps today's quality, and
 * PDF pages arrive already fitted. All or nothing: if the server refuses the
 * project or any picture, the project goes again (`abandonPagesProject`).
 */
export async function createPagesProject(input: {
  folderId: string;
  name: string;
  origin: PageOrigin;
  fileName: string;
  images: readonly ImageUpload[];
}): Promise<Result<Project>> {
  const { folderId, name, origin, fileName, images } = input;
  if (images.length === 0) return { ok: false, error: NO_IMAGES };
  if (images.length > MAX_PAGES) return { ok: false, error: TOO_MANY_PAGES };
  const fitted = await fitPages(images);
  if (!fitted.ok) {
    const failed = images[fitted.index]?.fileName ?? `Image ${fitted.index + 1}`;
    return { ok: false, error: tooDetailed(failed, images.length) };
  }
  const pages = newPages(fitted.pictures);
  const project = newProject({
    folderId,
    name,
    source: { kind: "pages", origin, pages, fileName },
  });
  const created = await dispatchConfirmed({ type: "project/create", project });
  if (!created.ok) return created;
  const stored = await uploadPages(project.id, pages, fitted.pictures);
  if (stored.length < pages.length) {
    await abandonPagesProject(project.id, stored);
    const error =
      origin === "pdf" ? SAVE_ERROR.pdf : SAVE_ERROR[images.length > 1 ? "images" : "image"];
    return storageFailed(error);
  }
  emitSquiggy({ type: "project-created", projectName: project.name });
  return { ok: true, value: project };
}

function findProject(id: string): Project | null {
  const state = getSnapshot();
  return state.status === "ready"
    ? (state.data.projects.find((project) => project.id === id) ?? null)
    : null;
}

/** Whether the workspace still holds the project (it may have been deleted meanwhile). */
export const hasProject = (id: string): boolean => findProject(id) !== null;

/**
 * `source` with `page` showing `image`, already stored under `blobKey`, one
 * revision on, so a share uploads it again.
 */
function withPageImage(
  source: PagesSource,
  page: Page,
  image: ImageUpload,
  blobKey: string,
): PagesSource {
  const { fileName, width, height } = image;
  const rev = (page.rev ?? 0) + 1;
  const pages = source.pages.map((entry) =>
    entry.id === page.id ? { ...entry, blobKey, name: fileName, width, height, rev } : entry,
  );
  // A one-page project is named after its file; a page of many keeps the project's name.
  return { ...source, pages, ...(pages.length === 1 ? { fileName } : {}) };
}

/**
 * Records a source whose new pictures are uploaded under `added`, then lets
 * the `replaced` pictures go; if the server refuses it, the new ones go instead.
 */
async function replaceWithStored(
  projectId: string,
  source: ProjectSource,
  added: readonly string[],
  replaced: readonly string[] = [],
): Promise<Result> {
  const result = await dispatchConfirmed({
    type: "project/replace-source",
    id: projectId,
    source,
    at: Date.now(),
  });
  for (const key of result.ok ? replaced : added) void discardWorkspaceBlob(projectId, key);
  return result;
}

/**
 * Makes `image` a page's picture. A website project becomes a one-page image
 * project (keeping its address as `referenceUrl`, and moving its frame pins
 * onto the page); on a page project, the page `pageId` (else the first) gets
 * the new picture, so its comments stay on it. All or nothing: the picture
 * goes under a new key, the project is updated (size and revision with it),
 * and only then is the old picture deleted; if saving the project fails, the
 * new picture is deleted and the page is as it was.
 */
export async function replaceWithImage(
  projectId: string,
  image: ImageUpload,
  target: { referenceUrl: string | undefined; pageId: string | null },
): Promise<Result> {
  const project = findProject(projectId);
  if (!project) return { ok: false, error: PROJECT_GONE };
  const { source } = project;
  if (source.kind === "pages") {
    const page = findPage(project, target.pageId ?? undefined)?.page ?? source.pages[0];
    if (!page) return { ok: false, error: PROJECT_GONE };
    // Within the page's share of the budget, like the project's other pages.
    const fitted = await fitPicture(image, pageByteBudget(source.pages.length));
    if (!fitted) return { ok: false, error: tooDetailed(image.fileName, source.pages.length) };
    const blobKey = pageImageKey(newId());
    const saved = await storeWorkspaceBlob(projectId, blobKey, fitted.blob);
    if (!saved.ok) return storageFailed(SAVE_ERROR.image);
    return replaceWithStored(
      projectId,
      withPageImage(source, page, fitted, blobKey),
      [blobKey],
      [page.blobKey],
    );
  }
  const pages = newPages([image]);
  if (!(await uploadPages(projectId, pages, [image]))) return storageFailed(SAVE_ERROR.image);
  const added = pages.map((entry) => entry.blobKey);
  return replaceWithStored(
    projectId,
    {
      kind: "pages",
      origin: "image",
      pages,
      fileName: image.fileName,
      ...(target.referenceUrl ? { referenceUrl: target.referenceUrl } : {}),
    },
    added,
  );
}

/** Archives a project, and Squiggy takes a nap; or brings it back from the archive. */
export function setProjectArchived(id: string, archived: boolean): Result {
  const result = commit({ type: "project/archive", id, archived, at: Date.now() });
  if (result.ok && archived) emitSquiggy({ type: "project-archived" });
  return result;
}

/** Gives a project a label (trimmed and capped), or takes it away with null. */
export function setProjectLabel(id: string, label: string | null): Result {
  const cleaned = label === null ? null : cleanLabel(label);
  return commit({ type: "project/label", id, label: cleaned || null });
}

/**
 * Sets where a project stands, or clears it with null. It shows at once and resolves once the
 * server has it; a refusal rolls it back, and the caller says so (with Retry). Squiggy is
 * happy once a project is Approved.
 */
export async function setProjectStage(id: string, stage: ProjectStage | null): Promise<Result> {
  const result = await dispatchConfirmed({ type: "project/stage", id, stage, at: Date.now() });
  if (result.ok && stage === "approved") emitSquiggy({ type: "stage-changed", stage });
  return result;
}

export const deleteProject = (id: string) =>
  deleted("project", commit({ type: "project/delete", id, at: Date.now() }));

/** Undo for `deleteProject`: pass the project and the comments, snapshots and replies it had. */
export const restoreProject = (
  project: Project,
  comments: Comment[],
  snapshots: Snapshot[],
  replies: Reply[],
) => dispatch({ type: "project/restore", project, comments, replies, snapshots });

/** Adds a comment and resolves once the server has it; on a refusal it's gone again. */
export function addComment(input: {
  id?: string;
  projectId: string;
  x: number;
  y: number;
  body: string;
  author: string;
  snapshotId?: string;
  pageId?: string;
  /** Placed on the live site (069): never with `snapshotId` or `pageId`. */
  live?: CommentLive;
  priority?: CommentPriority;
  clientInfo?: ClientInfo;
  /** Kept to the team (057): never on a review link. */
  teamOnly?: boolean;
  /** Who its words mention, by person key; missing or empty for nobody. */
  mentions?: string[];
}): Promise<Result<Comment>> {
  const now = Date.now();
  // The server gives the member's photo on every read; stamped now, it shows from the start.
  const avatar = ownAvatarSrc();
  const comment: Comment = {
    id: input.id ?? newId(),
    projectId: input.projectId,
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
    ...(input.teamOnly ? { teamOnly: true as const } : {}),
    ...(input.mentions?.length ? { mentions: input.mentions } : {}),
    mine: true,
    ...(avatar ? { authorAvatar: avatar } : {}),
  };
  return dispatchConfirmed({ type: "comment/add", comment }).then((result) =>
    withValue(result, comment),
  );
}

/** New words; `mentions` only when who they mention changed (left out, they stay). */
export const editComment = (id: string, body: string, mentions?: string[]) =>
  commit({
    type: "comment/edit",
    id,
    body: body.trim(),
    ...(mentions ? { mentions } : {}),
    at: Date.now(),
  });

function commentStatus(id: string): CommentStatus | null {
  const state = getSnapshot();
  if (state.status !== "ready") return null;
  return state.data.comments.find((comment) => comment.id === id)?.status ?? null;
}

/** Resolving an active comment makes Squiggy celebrate; reopening (Undo included) doesn't. */
export function setCommentStatus(id: string, status: CommentStatus): Result {
  const resolving = status === "resolved" && commentStatus(id) === "active";
  const result = commit({ type: "comment/set-status", id, status, at: Date.now() });
  if (result.ok && resolving) emitSquiggy({ type: "comment-resolved" });
  return result;
}

/** Sets a comment's priority, or clears it (null); rolled back with a notice if the server refuses. */
export const setCommentPriority = (id: string, priority: CommentPriority | null) =>
  commit({ type: "comment/set-priority", id, priority, at: Date.now() });

/**
 * Assigns a comment to the member whose person key is `assignee`, or to nobody (null), and
 * resolves once the server has it; a refusal rolls it back, and its `error` says why
 * (`NOT_A_MEMBER` for someone no longer in the workspace). `restore`: an Undo putting back who
 * had it, which emails nobody (D34).
 */
export const setCommentAssignee = (id: string, assignee: string | null, restore = false) =>
  dispatchConfirmed({
    type: "comment/set-assignee",
    id,
    assignee,
    ...(restore ? { restore: true as const } : {}),
  });

/**
 * Moves a comment's pin to `to` (percentages of its surface) and resolves once the server has
 * it; a refusal rolls it back, and its `error` says why. `cropPin`: where the pin was, in
 * surface px, kept as its crop's `pin` on the first move (D43). Undo is another move.
 */
export const moveComment = (
  id: string,
  to: { x: number; y: number },
  cropPin?: { x: number; y: number },
) =>
  dispatchConfirmed({
    type: "comment/move",
    id,
    x: to.x,
    y: to.y,
    ...(cropPin ? { cropPin } : {}),
    at: Date.now(),
  });

/**
 * Places a live pin again (W47b, D18) on the element `live` names, and resolves once the server
 * has it; a refusal rolls it back, and its `error` says why. There's no Undo.
 */
export const placeCommentAgain = (id: string, live: CommentLive) =>
  dispatchConfirmed({ type: "comment/place-again", id, live, at: Date.now() });

/** The project's comments in pin order as the store has them now; none while it isn't loaded. */
export function projectComments(projectId: string): readonly Comment[] {
  const state = getSnapshot();
  return state.status === "ready" ? commentsFor(state.data, projectId) : [];
}

/**
 * Keeps a comment to the team, or shows it to clients again (057), and
 * resolves once the server has it; a refusal (a client replied, 409) rolls it
 * back, and the caller says why.
 */
export const setCommentTeamOnly = (id: string, teamOnly: boolean) =>
  dispatchConfirmed({ type: "comment/set-team-only", id, teamOnly, at: Date.now() });

export const deleteComment = (id: string) =>
  deleted("comment", commit({ type: "comment/delete", id }));

export const attachCrop = (id: string, crop: CommentCrop) =>
  commit({ type: "comment/set-crop", id, crop });

/** The comment, or one of its replies (`replyId`), a reaction goes on. */
export interface ReactionTarget {
  commentId: string;
  replyId?: string;
}

/** The signed-in member as their own reaction shows them, until the server's read names them. */
function ownReactor(): ReactionActor {
  const me = getWorkspacePeople()?.find((person) => person.you);
  const state = getSnapshot();
  const name = me?.name ?? (state.status === "ready" ? state.data.authorName : null) ?? "";
  return { ...(me ? { key: me.key } : {}), name, you: true, team: true };
}

/**
 * Puts the member's `reaction` on the target (`on`), or takes it off, at once, and resolves once
 * the server has it; then Squiggy plays it. A refusal rolls it back, and its `error` is the toast
 * to show (`REACTION_ERROR`); the caller shows it, as nobody else does.
 */
export async function setReaction(
  target: ReactionTarget,
  reaction: ReactionId,
  on: boolean,
): Promise<Result> {
  const result = await dispatchConfirmed({
    type: "reaction/set",
    commentId: target.commentId,
    ...(target.replyId === undefined ? {} : { replyId: target.replyId }),
    reaction,
    on,
    actor: ownReactor(),
  });
  if (result.ok) emitSquiggy(ownReactionEvent(reaction, on));
  return result;
}

/** Records a capture whose image is already uploaded under `blobKey`. */
export function addSnapshot(snapshot: Omit<Snapshot, "createdAt">): Result<Snapshot> {
  const saved: Snapshot = { ...snapshot, createdAt: Date.now() };
  return withValue(commit({ type: "snapshot/add", snapshot: saved }), saved);
}

/**
 * Undo for `deleteComment`: the comment, then its replies, which are only
 * ever the member's own (`commentDeleteMode`, D25).
 */
export const restoreComment = (comment: Comment, replies: Reply[] = []) =>
  dispatch({ type: "comment/restore", comment, replies });

/**
 * How deleting someone else's comment ended: deleted, already gone, refused
 * (only the owner may), or not answered or failed (try again).
 */
export type ModeratedDelete = "deleted" | "gone" | "owner-only" | "offline" | "failed";

/**
 * Deletes for good at `path` (below the workspace), waiting for the server,
 * then takes the item out with `removed`. One already gone elsewhere leaves
 * too, and the workspace is read again.
 */
async function deleteForGood(
  path: string,
  removed: Action,
  item: "comment" | "reply",
): Promise<ModeratedDelete> {
  const result = await requestDirect("DELETE", path, {});
  if (result.ok || result.status === 404) {
    dispatch(removed);
    if (!result.ok) {
      void refresh();
      return "gone";
    }
    emitSquiggy({ type: "item-deleted", item });
    return "deleted";
  }
  if (result.status === 403) {
    void refresh();
    return "owner-only";
  }
  return result.status === 0 ? "offline" : "failed";
}

const commentApiPath = (comment: Pick<Comment, "projectId" | "id">) =>
  `/projects/${encodeURIComponent(comment.projectId)}/comments/${encodeURIComponent(comment.id)}`;

/**
 * Deletes a comment without Undo: someone else's (the owner moderating), or
 * one others replied to (D25), with its replies. It waits for the server: the
 * comment leaves the list only once it's gone there.
 */
export const deleteOthersComment = (comment: Comment): Promise<ModeratedDelete> =>
  deleteForGood(commentApiPath(comment), { type: "comment/removed", id: comment.id }, "comment");

/** Posts a reply and resolves once the server has it; on a refusal it's gone again. */
export function addReply(input: {
  id?: string;
  projectId: string;
  commentId: string;
  body: string;
  author: string;
  clientInfo?: ClientInfo;
  /** Kept to the team (057); under a team-only comment it is anyway. */
  teamOnly?: boolean;
  /** Who its words mention, by person key; missing or empty for nobody. */
  mentions?: string[];
}): Promise<Result<Reply>> {
  const avatar = ownAvatarSrc();
  const reply: Reply = {
    id: input.id ?? newId(),
    projectId: input.projectId,
    commentId: input.commentId,
    body: input.body.trim(),
    author: cleanName(input.author),
    createdAt: Date.now(),
    ...(input.clientInfo ? { clientInfo: input.clientInfo } : {}),
    ...(input.teamOnly ? { teamOnly: true as const } : {}),
    ...(input.mentions?.length ? { mentions: input.mentions } : {}),
    mine: true,
    ...(avatar ? { authorAvatar: avatar } : {}),
  };
  return dispatchConfirmed({ type: "reply/add", reply }).then((result) => withValue(result, reply));
}

/** New words for the member's own reply; `mentions` only when who they mention changed. */
export const editReply = (id: string, body: string, mentions?: string[]) =>
  commit({
    type: "reply/edit",
    id,
    body: body.trim(),
    ...(mentions ? { mentions } : {}),
    at: Date.now(),
  });

/** Keeps a reply to the team, or shows it to clients again (057); resolves once the server has it. */
export const setReplyTeamOnly = (id: string, teamOnly: boolean) =>
  dispatchConfirmed({ type: "reply/set-team-only", id, teamOnly });

/** Deletes the member's own reply; `restoreReply` is its Undo. */
export const deleteReply = (id: string) => deleted("reply", commit({ type: "reply/delete", id }));

/** Undo for `deleteReply`: back as the member's own, with its times. */
export const restoreReply = (reply: Reply) => dispatch({ type: "reply/restore", reply });

/**
 * Deletes someone else's reply (the owner moderating), without Undo: it
 * leaves the thread only once the server has deleted it.
 */
export const deleteOthersReply = (reply: Reply): Promise<ModeratedDelete> =>
  deleteForGood(
    `${commentApiPath({ projectId: reply.projectId, id: reply.commentId })}/replies/${encodeURIComponent(reply.id)}`,
    { type: "reply/removed", id: reply.id },
    "reply",
  );

export const setAuthorName = (name: string) =>
  commit({ type: "author/set", name: cleanName(name) });

/**
 * Makes a new share the project's review link in the workspace, so any of
 * its browsers can copy the link and sync. Resolves with the server's answer.
 */
export const shareProject = (id: string, share: ProjectShare) =>
  dispatchConfirmed({ type: "project/share", id, share });

/**
 * Sets how long the project's link takes client comments (`hours` from its
 * creation; null for no limit). Resolves with the server's answer.
 */
export const setReviewWindow = (id: string, hours: number | null) =>
  dispatchConfirmed({ type: "share/window", id, hours });

/**
 * Names the client the project's link is for (cleaned as the server cleans
 * it; blank clears it). Resolves with the server's answer.
 */
export const setShareClientName = (id: string, name: string) =>
  dispatchConfirmed({ type: "share/client", id, clientName: storedClientName(name) });

/** Shows the window the server last confirmed again, after a refused change; sends nothing. */
export const restoreReviewWindow = (id: string, hours: number | null) =>
  dispatch({ type: "share/window-restore", id, hours });

/**
 * Sets (or, with null, removes) the password guests of the project's link
 * must enter. The password goes straight to the server, never into an action
 * or the store; once it answers, the store takes when it was set.
 */
export async function setSharePassword(id: string, password: string | null): Promise<Result> {
  const removing = password === null;
  const result = await requestDirect<SharePasswordState>(
    removing ? "DELETE" : "PUT",
    `/projects/${encodeURIComponent(id)}/share-link/password`,
    removing ? {} : { password },
  );
  if (!result.ok) {
    const error = passwordRefusal(result.status, removing, result.body, askContext());
    return { ok: false, error };
  }
  dispatch({ type: "share/password", id, passwordSetAt: result.value.passwordSetAt });
  return { ok: true, value: undefined };
}

/** Takes a link's window, controls and sign-off as the server answered an Extend, Pause or Reopen. */
function applyReviewState(id: string, state: LinkReviewState): void {
  dispatch({
    type: "share/review",
    id,
    hours: state.reviewWindowHours,
    extendedUntil: state.extendedUntil,
    commentsPausedAt: state.commentsPausedAt,
    // A server from before sign-offs (mid-deploy) sends none.
    signOff: state.signOff ?? null,
  });
}

/** An Extend's answer: `noLimit` when another tab set No limit meanwhile, so there's nothing to extend. */
export type ExtendResult = Result<LinkReviewState> | { ok: false; error: string; noLimit: true };

/**
 * Extends the project's review link by `by` (from the later of now and its
 * current end). Only the server's answer reaches the store, never a guess.
 * Refused for No limit, the workspace is read again before it resolves, so
 * the window says so.
 */
export async function extendReview(id: string, by: Extension): Promise<ExtendResult> {
  const result = await requestDirect<LinkReviewState>(
    "POST",
    `/projects/${encodeURIComponent(id)}/share-link/extend`,
    { by },
  );
  if (!result.ok) {
    const error = extendRefusal(result.status, result.body, askContext());
    if (result.status !== 422) return { ok: false, error };
    // Read first, so the window shows No limit by the time the refusal is said.
    await refresh();
    return { ok: false, error, noLimit: true };
  }
  applyReviewState(id, result.value);
  return { ok: true, value: result.value };
}

/**
 * Pauses (`paused`) or resumes the project's link's comments. Only the
 * server's answer reaches the store, never a guess.
 */
export async function setCommentsPaused(
  id: string,
  paused: boolean,
): Promise<Result<LinkReviewState>> {
  const result = await requestDirect<LinkReviewState>(
    "PUT",
    `/projects/${encodeURIComponent(id)}/share-link/pause`,
    { paused },
  );
  if (!result.ok) {
    const error = pauseRefusal(result.status, paused, result.body, askContext());
    // Finished since this tab last read it: read again, so the row says so.
    if (result.status === 409) await refresh();
    const permission = notAllowedPermission(result.status, result.body);
    return permission ? { ok: false, error, notAllowed: permission } : { ok: false, error };
  }
  applyReviewState(id, result.value);
  return { ok: true, value: result.value };
}

/**
 * A Reopen's answer: `needsExtension` when the window closed while the
 * dialog was open (it then asks for one), `gone` when someone reopened it
 * first (the workspace is read again before it resolves).
 */
export type ReopenResult =
  | Result<ReopenedState>
  | { ok: false; error: string; needsExtension: true }
  | { ok: false; error: string; gone: true };

/**
 * Reopens the project's finished review, resuming paused comments and
 * extending the window by `extend` when given (D22). Only the server's
 * answer reaches the store, never a guess.
 */
export async function reopenReview(id: string, extend?: Extension): Promise<ReopenResult> {
  const result = await requestDirect<ReopenedState>(
    "POST",
    `/projects/${encodeURIComponent(id)}/share-link/reopen`,
    extend ? { extend } : {},
  );
  if (!result.ok) {
    const error = reopenRefusal(result.status, result.body, askContext());
    if (result.status === 422) return { ok: false, error, needsExtension: true };
    if (result.status !== 409) return { ok: false, error };
    await refresh();
    return { ok: false, error, gone: true };
  }
  applyReviewState(id, result.value);
  return { ok: true, value: result.value };
}

/**
 * The project's earlier client sign-offs, newest first (at most 5), for the
 * Share window's history: read when it's opened, never kept in the store.
 */
export async function loadSignOffHistory(id: string): Promise<Result<SignOffHistoryEntry[]>> {
  const workspaceId = connectedWorkspaceId();
  if (!workspaceId) return { ok: false, error: "disconnected" };
  const result = await call<SignOffHistoryEntry[]>(
    `/api/w/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(id)}/share-link/sign-offs`,
  );
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
}

/**
 * Emails the project's review link to `addresses` from the workspace. Nothing
 * of it goes through the store but how many people it has now reached.
 */
export async function sendShareInvites(
  id: string,
  addresses: readonly string[],
): Promise<InviteResult> {
  const answer = await requestDirect<InvitesSent>(
    "POST",
    `/projects/${encodeURIComponent(id)}/share-link/invites`,
    { addresses },
  );
  const refused = answer.ok ? null : notAllowedPermission(answer.status, answer.body);
  if (refused)
    return { ok: false, reason: "not-allowed", message: notAllowedMessage(refused, askContext()) };
  const result = inviteResult(answer, Date.now());
  if (result.ok) dispatch({ type: "share/invited", id, invitedCount: result.invitedCount });
  return result;
}

/**
 * Revokes the project's review link on the server (one already gone counts as
 * done) and forgets it. Resolves with the server's answer.
 */
export const unshareProject = (id: string) => dispatchConfirmed({ type: "project/unshare", id });
