import type { CommentLive } from "../live/comment-live";
import { setByKey, toggleIn } from "../reactions/aggregate";
import type { ReactionActor, ReactionId, Reactions } from "../reactions/reaction-set";
import { effectiveDeadline, reviewDeadline } from "../share/review-window";
import type { PulledReaction, SignOff } from "../share/types";
import { isArchived, withArchived, withLabel } from "./archive";
import { folderMoveProblem, subtreeIds } from "./folders";
import { placeComment } from "./pages";
import { prunableSnapshotIds } from "./snapshots";
import { withStage } from "./stage";
import type {
  ClientEdit,
  Comment,
  CommentCrop,
  CommentPriority,
  CommentStatus,
  Folder,
  Project,
  ProjectShare,
  ProjectSource,
  ProjectStage,
  Reply,
  Snapshot,
  SquintData,
} from "./types";

export type Action =
  | { type: "folder/create"; folder: Folder }
  | { type: "folder/rename"; id: string; name: string }
  /** Moves a folder into another (`parentId`), or to the top level (null). Never into itself. */
  | { type: "folder/move"; id: string; parentId: string | null }
  /** Deletes the folder and everything inside it, at any depth. */
  | { type: "folder/delete"; id: string; at: number }
  | { type: "project/create"; project: Project }
  | { type: "project/rename"; id: string; name: string; at: number }
  | { type: "project/move"; id: string; folderId: string; at: number }
  | { type: "project/replace-source"; id: string; source: ProjectSource; at: number }
  | { type: "project/delete"; id: string; at: number }
  /**
   * Undoes a page project whose pictures didn't upload: gone for good, not to
   * the trash, so any member may (the server keeps it if it holds anything).
   */
  | { type: "project/abandon"; id: string }
  /** Archives a project (an archived one keeps its dates) or unarchives it. */
  | { type: "project/archive"; id: string; archived: boolean; at: number }
  /** Gives a project a label, or takes it away (null). */
  | { type: "project/label"; id: string; label: string | null }
  /** Sets where a project stands (`at` is when), or clears it (null). The same stage changes nothing. */
  | { type: "project/stage"; id: string; stage: ProjectStage | null; at: number }
  /**
   * Undo for a delete: puts the project, its comments, their replies and its
   * snapshots back exactly as they were.
   */
  | {
      type: "project/restore";
      project: Project;
      comments: Comment[];
      replies: Reply[];
      snapshots: Snapshot[];
    }
  | { type: "comment/add"; comment: Comment }
  /**
   * Undo for a delete: puts the comment back with its original id, number and
   * timestamps, then its `replies` (only ever the member's own, D25).
   */
  | { type: "comment/restore"; comment: Comment; replies?: Reply[] }
  /**
   * New words for a comment. `mentions`: who they mention now (person keys), only when that
   * changed; left out, the mentions stay as they are.
   */
  | { type: "comment/edit"; id: string; body: string; mentions?: string[]; at: number }
  | { type: "comment/set-status"; id: string; status: CommentStatus; at: number }
  /** Sets how much a comment matters, or clears it (null). Never an edit: `editedAt` stays. */
  | { type: "comment/set-priority"; id: string; priority: CommentPriority | null; at: number }
  /**
   * Assigns a comment to a member (their person key), or to nobody (null), D27. Neither an edit
   * nor a change a review link hears of: no time moves, the comment's or its project's.
   * `restore`: an Undo putting back who had it, which the server emails nobody about (D34).
   */
  | { type: "comment/set-assignee"; id: string; assignee: string | null; restore?: true }
  /**
   * Moves a comment's pin on its surface (D42); a website comment from before snapshots can't.
   * `cropPin`, where the pin was in surface px, becomes its crop's `pin` on the first move only
   * (D43). Never an edit: `editedAt` stays.
   */
  | {
      type: "comment/move";
      id: string;
      x: number;
      y: number;
      cropPin?: { x: number; y: number };
      at: number;
    }
  /**
   * Places a live pin again (W47b, D18): a comment on the live site gets a new route, anchor,
   * viewport and breakpoint, and its pin's place is the anchor's spot in the viewport. Its crop
   * stays. Never an edit: `editedAt` stays.
   */
  | { type: "comment/place-again"; id: string; live: CommentLive; at: number }
  /**
   * Keeps a team comment to the team, or shows it to clients again (057). Its
   * replies written while it's team only stay so (the server's rule too).
   */
  | { type: "comment/set-team-only"; id: string; teamOnly: boolean; at: number }
  /** Deletes a comment, and its replies with it. */
  | { type: "comment/delete"; id: string }
  /**
   * Takes out a comment the server has already deleted (someone else's, or one
   * others replied to, after a confirm), and its replies; sends nothing.
   */
  | { type: "comment/removed"; id: string }
  /** Attaches the picture saved after posting. Not an edit: timestamps stay as they are. */
  | { type: "comment/set-crop"; id: string; crop: CommentCrop }
  /** A reply under its comment (`commentId`). It never reopens the comment (D5). */
  | { type: "reply/add"; reply: Reply }
  /** Undo for a delete of the member's own reply: back with its id and times. */
  | { type: "reply/restore"; reply: Reply }
  /**
   * New words for a reply; different ones mark it edited. `mentions`, as on `comment/edit`: who
   * they mention now, only when that changed.
   */
  | { type: "reply/edit"; id: string; body: string; mentions?: string[]; at: number }
  /** Keeps a team reply to the team, or shows it to clients again (057). Never an edit. */
  | { type: "reply/set-team-only"; id: string; teamOnly: boolean }
  | { type: "reply/delete"; id: string }
  /** Takes out a reply the server has already deleted (someone else's, after a confirm); sends nothing. */
  | { type: "reply/removed"; id: string }
  /**
   * Puts the viewer's (`actor`) reaction on a comment, or on its reply `replyId`, or takes it off.
   * Neither an edit nor a change a review link hears of: no time moves.
   */
  | {
      type: "reaction/set";
      commentId: string;
      replyId?: string;
      reaction: ReactionId;
      on: boolean;
      actor: ReactionActor;
    }
  | { type: "snapshot/add"; snapshot: Snapshot }
  /**
   * Drops snapshots that are neither a project's latest nor under any comment,
   * except those whose image a pending Undo holds (`held` blob keys).
   */
  | { type: "snapshot/prune"; held: readonly string[] }
  | { type: "author/set"; name: string }
  | { type: "project/share"; id: string; share: ProjectShare }
  | { type: "project/unshare"; id: string }
  /**
   * How long the project's link takes client comments: `hours` from the
   * link's creation (null for no limit). Ending before now closes it at once.
   */
  | { type: "share/window"; id: string; hours: number | null }
  /**
   * Puts back the window the server last confirmed, after a refused change,
   * with the extension it still has. Nothing to send: the server already has it.
   */
  | { type: "share/window-restore"; id: string; hours: number | null }
  /**
   * The link's window and controls as the server answered an Extend, a Pause
   * or a Reopen: its hours, its extension, since when comments are paused
   * (null for none) and its open sign-off (null once reopened). Nothing to
   * send: the server has them already.
   */
  | {
      type: "share/review";
      id: string;
      hours: number | null;
      extendedUntil: number | null;
      commentsPausedAt: number | null;
      signOff: SignOff | null;
    }
  /**
   * The link's password as the server now has it: set at `passwordSetAt`, or
   * none (null). Nothing to send: the server answered the change already.
   */
  | { type: "share/password"; id: string; passwordSetAt: number | null }
  /** Names the client the link is for, or with null clears the name; saved to the server. */
  | { type: "share/client"; id: string; clientName: string | null }
  /**
   * How many people the link's invitation emails have now gone to, as the
   * server counted them after a send. Nothing to send: the server answered already.
   */
  | { type: "share/invited"; id: string; invitedCount: number }
  /** A push or pull succeeded. */
  | { type: "share/synced"; id: string; at: number }
  /**
   * Client additions pulled from the share. Idempotent: ids already here are
   * skipped, so a repeated pull changes nothing. The owner's copy wins.
   * `edits` change only the words (and when) of client comments still here;
   * one deleted here is never brought back by its edit (4.12). A reply only
   * lands under a comment of the project that's here (or merged with it).
   * `reactions`, guests' comment reactions in the link's order, go on or off by
   * the guest's key on comments and replies of the project that are here;
   * those on any other target are skipped.
   */
  | {
      type: "share/merge";
      id: string;
      comments: Comment[];
      replies?: Reply[];
      snapshots: Snapshot[];
      edits?: ClientEdit[];
      reactions?: PulledReaction[];
      cursor: number;
      at: number;
    };

function updateShare(
  data: SquintData,
  id: string,
  change: (share: ProjectShare) => ProjectShare,
): SquintData {
  return {
    ...data,
    projects: data.projects.map((project) =>
      project.id === id && project.share ? { ...project, share: change(project.share) } : project,
    ),
  };
}

/**
 * The project's client comments with `edits` applied: only their words and
 * when they changed, and only where the edit is newer. Null when none changed.
 */
function applyClientEdits(
  comments: Comment[],
  projectId: string,
  edits: readonly ClientEdit[],
): Comment[] | null {
  const byId = new Map(edits.map((edit) => [edit.id, edit]));
  let changed = false;
  const next = comments.map((comment) => {
    const edit = byId.get(comment.id);
    if (!edit || !comment.fromClient || comment.projectId !== projectId) return comment;
    if (comment.editedAt !== undefined && comment.editedAt >= edit.editedAt) return comment;
    changed = true;
    // `updatedAt` moves as the link's did, so the owner's copy matches it and isn't pushed again.
    const updatedAt = Math.max(comment.updatedAt, edit.editedAt);
    return { ...comment, body: edit.body, editedAt: edit.editedAt, updatedAt };
  });
  return changed ? next : null;
}

function mergeShared(data: SquintData, action: Extract<Action, { type: "share/merge" }>) {
  const project = data.projects.find((entry) => entry.id === action.id);
  if (!project?.share) return data;
  const commentIds = new Set(data.comments.map((comment) => comment.id));
  const snapshotIds = new Set(data.snapshots.map((snapshot) => snapshot.id));
  // The server checked each page when the comment was posted; the owner may have removed it since.
  const comments = action.comments
    .filter((comment) => !commentIds.has(comment.id))
    .map((comment) => placeComment(comment, project));
  const snapshots = action.snapshots.filter((snapshot) => !snapshotIds.has(snapshot.id));
  const edited = applyClientEdits(data.comments, action.id, action.edits ?? []);
  const merged = updateShare(data, action.id, (share) => ({
    ...share,
    cursor: Math.max(share.cursor, action.cursor),
    lastSyncedAt: action.at,
  }));
  const withComments = { ...merged, comments: [...(edited ?? merged.comments), ...comments] };
  const replies = (action.replies ?? []).filter((reply) => reply.projectId === action.id);
  const withReplies = addReplies(withComments, replies);
  const withReactions = applyPulledReactions(
    withReplies ?? withComments,
    action.id,
    action.reactions ?? [],
  );
  const touched =
    comments.length > 0 || snapshots.length > 0 || edited !== null || withReplies !== null;
  if (!touched && !withReactions) return merged;
  // Reactions alone never touch the project, as a member's own don't (`reaction/set`).
  return {
    ...(withReactions ?? withReplies ?? withComments),
    snapshots: [...merged.snapshots, ...snapshots],
    projects: touched ? touchProject(merged.projects, action.id, action.at) : merged.projects,
  };
}

/**
 * Guests' reactions pulled from the project's link, applied in order (§3.3): each goes on or off
 * by the guest's key, under the name they reacted with, on a comment or reply of the project
 * that's here. One on anything else (a comment not merged yet, or deleted here) is skipped: the
 * server's mirror keeps it. Null when nothing changed.
 */
function applyPulledReactions(
  data: SquintData,
  projectId: string,
  pulled: readonly PulledReaction[],
): SquintData | null {
  const comments = new Map(
    data.comments
      .filter((entry) => entry.projectId === projectId)
      .map((entry) => [entry.id, entry]),
  );
  const replies = new Map(
    data.replies.filter((entry) => entry.projectId === projectId).map((entry) => [entry.id, entry]),
  );
  const changedComments = new Map<string, Comment>();
  const changedReplies = new Map<string, Reply>();
  for (const { commentId, replyId, reaction, key, name, removed, at } of pulled) {
    const actor = { name, key, at };
    if (replyId === null) {
      const target = changedComments.get(commentId) ?? comments.get(commentId);
      if (!target) continue;
      const reactions = setByKey(target.reactions, reaction, actor, !removed);
      if (reactions !== target.reactions)
        changedComments.set(commentId, withReactions(target, reactions));
      continue;
    }
    const target = changedReplies.get(replyId) ?? replies.get(replyId);
    if (target?.commentId !== commentId) continue;
    const reactions = setByKey(target.reactions, reaction, actor, !removed);
    if (reactions !== target.reactions)
      changedReplies.set(replyId, withReactions(target, reactions));
  }
  if (changedComments.size === 0 && changedReplies.size === 0) return null;
  return {
    ...data,
    comments: data.comments.map((entry) =>
      entry.projectId === projectId ? (changedComments.get(entry.id) ?? entry) : entry,
    ),
    replies: data.replies.map((entry) =>
      entry.projectId === projectId ? (changedReplies.get(entry.id) ?? entry) : entry,
    ),
  };
}

/** Adds a comment where its project can show it (see `placeComment`); unknown projects are a no-op. */
function addComment(data: SquintData, comment: Comment): SquintData | null {
  const project = data.projects.find((entry) => entry.id === comment.projectId);
  return project ? { ...data, comments: [...data.comments, placeComment(comment, project)] } : null;
}

/** A new source: the project's comments move onto surfaces it has (frame pins onto its first page). */
function replaceSource(
  data: SquintData,
  action: Extract<Action, { type: "project/replace-source" }>,
) {
  const target = data.projects.find((project) => project.id === action.id);
  if (!target) return data;
  const project: Project = { ...target, source: action.source, updatedAt: action.at };
  return {
    ...data,
    projects: data.projects.map((entry) => (entry.id === action.id ? project : entry)),
    comments: data.comments.map((comment) =>
      comment.projectId === action.id ? placeComment(comment, project) : comment,
    ),
  };
}

/** Applies `change` to the project `id`; the same data when it's unknown or `change` says null. */
function updateProject(
  data: SquintData,
  id: string,
  change: (project: Project) => Project | null,
): SquintData {
  const target = data.projects.find((project) => project.id === id);
  const changed = target ? change(target) : null;
  if (!changed) return data;
  return {
    ...data,
    projects: data.projects.map((project) => (project.id === id ? changed : project)),
  };
}

function touchProject(projects: Project[], id: string, at: number): Project[] {
  return projects.map((project) => (project.id === id ? { ...project, updatedAt: at } : project));
}

/** A comment's priority, null for none (or no such comment). */
function commentPriority(data: SquintData, id: string): CommentPriority | null {
  return data.comments.find((comment) => comment.id === id)?.priority ?? null;
}

function updateComment(
  data: SquintData,
  id: string,
  at: number,
  change: (comment: Comment) => Comment,
): SquintData {
  const target = data.comments.find((comment) => comment.id === id);
  if (!target) return data;
  return {
    ...data,
    comments: data.comments.map((comment) => (comment.id === id ? change(comment) : comment)),
    projects: touchProject(data.projects, target.projectId, at),
  };
}

/**
 * Whether a comment's pin can move (D42): it sits on a snapshot or a page. A website comment
 * from before snapshots is placed on a live frame whose layout changes, so it stays put.
 */
export function isMovable(comment: Pick<Comment, "snapshotId" | "pageId">): boolean {
  return Boolean(comment.snapshotId || comment.pageId);
}

/** `item` with `teamOnly` set, or without it: the flag is only ever there as true. */
function withTeamOnly<T extends { teamOnly?: true }>(item: T, teamOnly: boolean): T {
  const { teamOnly: _previous, ...rest } = item;
  return (teamOnly ? { ...rest, teamOnly: true } : rest) as T;
}

/** `comment` assigned to `assignee`, or without the field for nobody. */
function withAssignee(comment: Comment, assignee: string | null): Comment {
  const { assignee: _previous, ...rest } = comment;
  return assignee ? { ...rest, assignee } : rest;
}

/** `item` with `mentions` as who its words mention, or as it is when they didn't change. */
function withMentions<T extends { mentions?: string[] }>(item: T, mentions?: string[]): T {
  if (mentions === undefined) return item;
  const { mentions: _previous, ...rest } = item;
  return (mentions.length ? { ...rest, mentions } : rest) as T;
}

/**
 * A new reply of the team's under a team-only comment is team only too, for
 * good, as the server stores it (B2); a client's never is.
 */
function inheritTeamOnly(data: SquintData, reply: Reply): Reply {
  if (reply.fromClient || reply.teamOnly) return reply;
  const parent = data.comments.find(
    (comment) => comment.id === reply.commentId && comment.projectId === reply.projectId,
  );
  return parent?.teamOnly ? { ...reply, teamOnly: true } : reply;
}

/**
 * Adds replies under comments the data has (a reply whose comment is gone has
 * nowhere to show); ids already here are skipped. Null when none was added.
 */
function addReplies(data: SquintData, replies: readonly Reply[]): SquintData | null {
  const commentKeys = new Set(data.comments.map((comment) => `${comment.projectId}/${comment.id}`));
  const replyIds = new Set(data.replies.map((reply) => reply.id));
  const added = replies.filter(
    (reply) => commentKeys.has(`${reply.projectId}/${reply.commentId}`) && !replyIds.has(reply.id),
  );
  return added.length > 0 ? { ...data, replies: [...data.replies, ...added] } : null;
}

/**
 * A deleted comment or reply put back (Undo) without the reactions it had: deleting it deleted
 * them on the server (the foreign key cascades), and a restore doesn't bring them back.
 */
function withoutReactions<T extends Comment | Reply>(item: T): T {
  if (!item.reactions) return item;
  const { reactions: _gone, ...rest } = item;
  return rest as T;
}

/** `item` with `reactions`, without the field once none are left. */
function withReactions<T extends Comment | Reply>(item: T, reactions: Reactions): T {
  const { reactions: _previous, ...rest } = item;
  return (Object.keys(reactions).length ? { ...rest, reactions } : rest) as T;
}

/** `item` with its reactions toggled (`toggleIn`), without the field once none are left. */
function withReaction<T extends Comment | Reply>(
  item: T,
  action: Extract<Action, { type: "reaction/set" }>,
): T {
  if (Boolean(item.reactions?.[action.reaction]?.mine) === action.on) return item;
  return withReactions(item, toggleIn(item.reactions, action.reaction, action.actor, action.on));
}

/** A reaction toggled on its comment, or its reply; unknown targets and repeats change nothing. */
function setReaction(data: SquintData, action: Extract<Action, { type: "reaction/set" }>) {
  if (action.replyId === undefined) {
    const target = data.comments.find((comment) => comment.id === action.commentId);
    if (!target) return data;
    const next = withReaction(target, action);
    if (next === target) return data;
    return {
      ...data,
      comments: data.comments.map((comment) => (comment === target ? next : comment)),
    };
  }
  const target = data.replies.find(
    (reply) => reply.id === action.replyId && reply.commentId === action.commentId,
  );
  if (!target) return data;
  const next = withReaction(target, action);
  if (next === target) return data;
  return { ...data, replies: data.replies.map((reply) => (reply === target ? next : reply)) };
}

/** Takes out a comment and its replies. */
function removeComment(data: SquintData, id: string): SquintData {
  const target = data.comments.find((comment) => comment.id === id);
  if (!target) return data;
  return {
    ...data,
    comments: data.comments.filter((comment) => comment.id !== id),
    replies: data.replies.filter(
      (reply) => reply.commentId !== id || reply.projectId !== target.projectId,
    ),
  };
}

/** Takes out the projects `ids` with everything in them. */
function removeProjects(data: SquintData, ids: ReadonlySet<string>): SquintData {
  return {
    ...data,
    projects: data.projects.filter((project) => !ids.has(project.id)),
    comments: data.comments.filter((comment) => !ids.has(comment.projectId)),
    replies: data.replies.filter((reply) => !ids.has(reply.projectId)),
    snapshots: data.snapshots.filter((snapshot) => !ids.has(snapshot.projectId)),
  };
}

/** Pure state transitions. Unknown ids are no-ops, so stale UI can never corrupt data. */
export function reduce(data: SquintData, action: Action): SquintData {
  switch (action.type) {
    case "folder/create": {
      const { parentId } = action.folder;
      if (parentId !== null && !data.folders.some((folder) => folder.id === parentId)) return data;
      return { ...data, folders: [...data.folders, action.folder] };
    }
    case "folder/rename":
      return {
        ...data,
        folders: data.folders.map((folder) =>
          folder.id === action.id ? { ...folder, name: action.name } : folder,
        ),
      };
    case "folder/move":
      if (folderMoveProblem(data.folders, action.id, action.parentId)) return data;
      return {
        ...data,
        folders: data.folders.map((folder) =>
          folder.id === action.id ? { ...folder, parentId: action.parentId } : folder,
        ),
      };
    case "folder/delete": {
      if (!data.folders.some((folder) => folder.id === action.id)) return data;
      const folderIds = subtreeIds(data.folders, action.id);
      // Every project needs a folder, so the last folders stay.
      if (folderIds.size >= data.folders.length) return data;
      const removedProjects = data.projects.filter((project) => folderIds.has(project.folderId));
      const removed = new Set(removedProjects.map((p) => p.id));
      return {
        ...removeProjects(data, removed),
        folders: data.folders.filter((folder) => !folderIds.has(folder.id)),
      };
    }
    case "project/create":
      if (!data.folders.some((folder) => folder.id === action.project.folderId)) return data;
      if (action.project.source.kind === "pages" && action.project.source.pages.length === 0) {
        return data;
      }
      return { ...data, projects: [...data.projects, action.project] };
    case "project/rename":
      return {
        ...data,
        projects: data.projects.map((project) =>
          project.id === action.id
            ? { ...project, name: action.name, updatedAt: action.at }
            : project,
        ),
      };
    case "project/move":
      if (!data.folders.some((folder) => folder.id === action.folderId)) return data;
      return {
        ...data,
        projects: data.projects.map((project) =>
          project.id === action.id
            ? { ...project, folderId: action.folderId, updatedAt: action.at }
            : project,
        ),
      };
    case "project/replace-source":
      return replaceSource(data, action);
    case "project/delete":
    case "project/abandon":
      return removeProjects(data, new Set([action.id]));
    case "project/archive":
      return updateProject(data, action.id, (project) =>
        isArchived(project) === action.archived
          ? null
          : withArchived(project, action.archived, action.at),
      );
    case "project/label":
      return updateProject(data, action.id, (project) =>
        (project.label ?? null) === action.label ? null : withLabel(project, action.label),
      );
    case "project/stage":
      return updateProject(data, action.id, (project) =>
        (project.stage ?? null) === action.stage
          ? null
          : withStage(project, action.stage, action.at),
      );
    case "project/restore":
      if (data.projects.some((project) => project.id === action.project.id)) return data;
      if (!data.folders.some((folder) => folder.id === action.project.folderId)) return data;
      return {
        ...data,
        projects: [...data.projects, action.project],
        comments: [...data.comments, ...action.comments],
        replies: [...data.replies, ...action.replies],
        snapshots: [...data.snapshots, ...action.snapshots],
      };
    case "comment/restore": {
      if (data.comments.some((comment) => comment.id === action.comment.id)) return data;
      const restored = addComment(data, withoutReactions(action.comment));
      const replies = (action.replies ?? []).map(withoutReactions);
      return restored ? (addReplies(restored, replies) ?? restored) : data;
    }
    case "comment/add": {
      const added = addComment(data, action.comment);
      if (!added) return data;
      return {
        ...added,
        projects: touchProject(data.projects, action.comment.projectId, action.comment.createdAt),
      };
    }
    case "comment/edit":
      return updateComment(data, action.id, action.at, (comment) =>
        withMentions(
          comment.body === action.body
            ? { ...comment, updatedAt: action.at }
            : { ...comment, body: action.body, updatedAt: action.at, editedAt: action.at },
          action.mentions,
        ),
      );
    case "comment/set-status":
      return updateComment(data, action.id, action.at, (comment) => {
        const { resolvedAt: _previous, ...rest } = comment;
        return action.status === "resolved"
          ? { ...rest, status: "resolved", resolvedAt: action.at }
          : { ...rest, status: "active" };
      });
    case "comment/set-priority":
      // Unchanged, or no such comment (`updateComment` leaves the data as it is): nothing to send.
      if (commentPriority(data, action.id) === action.priority) return data;
      return updateComment(data, action.id, action.at, ({ priority: _previous, ...comment }) =>
        action.priority === null
          ? { ...comment, updatedAt: action.at }
          : { ...comment, priority: action.priority, updatedAt: action.at },
      );
    case "comment/set-assignee": {
      const target = data.comments.find((comment) => comment.id === action.id);
      if (!target || (target.assignee ?? null) === action.assignee) return data;
      return {
        ...data,
        comments: data.comments.map((comment) =>
          comment.id === action.id ? withAssignee(comment, action.assignee) : comment,
        ),
      };
    }
    case "comment/move": {
      const target = data.comments.find((comment) => comment.id === action.id);
      if (!target || !isMovable(target)) return data;
      if (target.x === action.x && target.y === action.y) return data;
      return updateComment(data, action.id, action.at, (comment) => ({
        ...comment,
        x: action.x,
        y: action.y,
        updatedAt: action.at,
        ...(comment.crop && !comment.crop.pin && action.cropPin
          ? { crop: { ...comment.crop, pin: action.cropPin } }
          : {}),
      }));
    }
    case "comment/place-again": {
      const target = data.comments.find((comment) => comment.id === action.id);
      if (!target?.live) return data;
      return updateComment(data, action.id, action.at, (comment) => ({
        ...comment,
        live: action.live,
        x: action.live.anchor.viewportXPct,
        y: action.live.anchor.viewportYPct,
        updatedAt: action.at,
      }));
    }
    case "comment/set-team-only": {
      const target = data.comments.find((comment) => comment.id === action.id);
      if (!target || Boolean(target.teamOnly) === action.teamOnly || target.fromClient) return data;
      return updateComment(data, action.id, action.at, (comment) => ({
        ...withTeamOnly(comment, action.teamOnly),
        updatedAt: action.at,
      }));
    }
    case "comment/delete":
    case "comment/removed":
      return removeComment(data, action.id);
    case "comment/set-crop":
      if (!data.comments.some((comment) => comment.id === action.id)) return data;
      return {
        ...data,
        comments: data.comments.map((comment) =>
          comment.id === action.id ? { ...comment, crop: action.crop } : comment,
        ),
      };
    case "reply/add":
      return addReplies(data, [inheritTeamOnly(data, action.reply)]) ?? data;
    case "reply/restore":
      return addReplies(data, [withoutReactions(action.reply)]) ?? data;
    case "reply/set-team-only": {
      const target = data.replies.find((reply) => reply.id === action.id);
      if (!target || Boolean(target.teamOnly) === action.teamOnly || target.fromClient) return data;
      return {
        ...data,
        replies: data.replies.map((reply) =>
          reply.id === action.id ? withTeamOnly(reply, action.teamOnly) : reply,
        ),
      };
    }
    case "reply/edit": {
      const target = data.replies.find((reply) => reply.id === action.id);
      if (!target || (target.body === action.body && action.mentions === undefined)) return data;
      return {
        ...data,
        replies: data.replies.map((reply) =>
          reply.id !== action.id
            ? reply
            : withMentions(
                reply.body === action.body
                  ? reply
                  : { ...reply, body: action.body, editedAt: action.at },
                action.mentions,
              ),
        ),
      };
    }
    case "reply/delete":
    case "reply/removed":
      if (!data.replies.some((reply) => reply.id === action.id)) return data;
      return { ...data, replies: data.replies.filter((reply) => reply.id !== action.id) };
    case "reaction/set":
      return setReaction(data, action);
    case "snapshot/add":
      if (!data.projects.some((project) => project.id === action.snapshot.projectId)) return data;
      if (data.snapshots.some((snapshot) => snapshot.id === action.snapshot.id)) return data;
      return { ...data, snapshots: [...data.snapshots, action.snapshot] };
    case "snapshot/prune": {
      const prunable = prunableSnapshotIds(data, new Set(action.held));
      if (prunable.size === 0) return data;
      return {
        ...data,
        snapshots: data.snapshots.filter((snapshot) => !prunable.has(snapshot.id)),
      };
    }
    case "author/set":
      return { ...data, authorName: action.name };
    case "project/share":
      return {
        ...data,
        projects: data.projects.map((project) =>
          project.id === action.id ? { ...project, share: action.share } : project,
        ),
      };
    case "project/unshare":
      return {
        ...data,
        projects: data.projects.map((project) => {
          if (project.id !== action.id || !project.share) return project;
          const { share: _revoked, ...rest } = project;
          return rest;
        }),
      };
    case "share/synced":
      return updateShare(data, action.id, (share) => ({ ...share, lastSyncedAt: action.at }));
    case "share/window":
      // A window chosen replaces the extension (D37): it counts from the link's creation again.
      return updateShare(data, action.id, ({ extendedUntil: _replaced, ...share }) => ({
        ...share,
        reviewWindowHours: action.hours,
        reviewEndsAt: reviewDeadline(share.createdAt, action.hours),
      }));
    case "share/window-restore":
      return updateShare(data, action.id, (share) => ({
        ...share,
        reviewWindowHours: action.hours,
        reviewEndsAt: effectiveDeadline(share.createdAt, action.hours, share.extendedUntil ?? null),
      }));
    case "share/review":
      return updateShare(
        data,
        action.id,
        ({ extendedUntil: _extended, commentsPausedAt: _paused, signOff: _open, ...share }) => ({
          ...share,
          reviewWindowHours: action.hours,
          reviewEndsAt: effectiveDeadline(share.createdAt, action.hours, action.extendedUntil),
          ...(action.extendedUntil === null ? {} : { extendedUntil: action.extendedUntil }),
          ...(action.commentsPausedAt === null
            ? {}
            : { commentsPausedAt: action.commentsPausedAt }),
          ...(action.signOff === null ? {} : { signOff: action.signOff }),
        }),
      );
    case "share/password":
      return updateShare(data, action.id, ({ passwordSetAt: _previous, ...share }) =>
        action.passwordSetAt === null ? share : { ...share, passwordSetAt: action.passwordSetAt },
      );
    case "share/client":
      return updateShare(data, action.id, ({ clientName: _previous, ...share }) =>
        action.clientName === null ? share : { ...share, clientName: action.clientName },
      );
    case "share/invited":
      return updateShare(data, action.id, (share) => ({
        ...share,
        invitedCount: action.invitedCount,
      }));
    case "share/merge":
      return mergeShared(data, action);
  }
}
