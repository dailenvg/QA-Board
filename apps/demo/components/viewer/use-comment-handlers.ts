import type { Dispatch, SetStateAction } from "react";
import { commentDeleteMode } from "@/lib/store/replies";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { Comment, CommentPriority } from "@/lib/store/types";
import type { DialogState } from "@/lib/use-dialog-state";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { Person } from "@/lib/workspace/types";
import type { ToastInput } from "../ui/ToastProvider";
import { commentRights, type CommentViewer } from "./comment-rights";
import { copyCommentLink } from "./copy-comment-link";
import type { ForGoodComment } from "./DeleteOthersCommentDialog";
import type { PeopleFilter } from "./people-view";
import { priorityChangeNote, showsPriority, type CommentView } from "./priority-view";
import { hidesOnToggle, type ReactionFilter } from "./reaction-view";
import type { CommentFrom, CommentTab } from "./types";
import { useCommentActions } from "./use-comment-actions";
import { useCommentAssign } from "./use-comment-assign";
import { useLiveNote } from "./use-live-note";
import type { usePinMove } from "./use-pin-move";
import type { useViewerThreads } from "./use-viewer-threads";

interface CommentHandlersOptions {
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
  /** The comments of the list on screen, in order, for the card focus moves to after a delete. */
  ordered: readonly Comment[];
  tab: CommentTab;
  priorityFilter: CommentView["filter"];
  /** The People filter as it narrows the list: "Assigned to me" hides others' assignments. */
  peopleFilter: PeopleFilter;
  /** The Reactions filter: Needs thought hides a comment once its last "Hmm" is taken back. */
  reactionFilter: ReactionFilter;
  /** The workspace's people in the team's viewer (`useMentionPeople`); null elsewhere. */
  people: readonly Person[] | null;
  /** The comment as the store has it now, for an Undo or a Retry. */
  commentOf: (id: string) => Comment | undefined;
  viewer: CommentViewer;
  replyThreads: ReturnType<typeof useViewerThreads>;
  deleting: DialogState<Comment>;
  moderating: DialogState<ForGoodComment>;
  pinMove: ReturnType<typeof usePinMove>;
  /** Phones and tablets, where a card's sheet collapses to show the stage. */
  docked: boolean;
  numberOf: (id: string) => string;
  /** A comment's link, as Copy link puts it on the clipboard. */
  commentHref: (commentId: string) => string;
  forget: (id: string) => void;
  setOpenId: Dispatch<SetStateAction<string | null>>;
  celebrate: () => void;
  focusPanelHeading: () => void;
  returnFocusToCanvas: () => void;
}

/**
 * What a comment's actions do around the store's change: where focus and the open popover go
 * once a comment is resolved, deleted, re-prioritised or put into move mode, who must confirm a
 * delete, and what the live region says about a priority change or a reaction picked.
 */
export function useCommentHandlers({
  backend,
  toast,
  ordered,
  tab,
  priorityFilter,
  peopleFilter,
  reactionFilter,
  people,
  commentOf,
  viewer,
  replyThreads,
  deleting,
  moderating,
  pinMove,
  docked,
  numberOf,
  commentHref,
  forget,
  setOpenId,
  celebrate,
  focusPanelHeading,
  returnFocusToCanvas,
}: CommentHandlersOptions) {
  /**
   * The live region's line after a priority is changed from More (`priorityChangeNote`), or a
   * reaction is picked or its chip taken away (`reactionNote`): the newest change said, the same
   * one twice included.
   */
  const [changeNote, announce] = useLiveNote();
  const copyLink = (comment: Comment) => copyCommentLink(commentHref(comment.id), toast);

  const commentActions = useCommentActions({
    backend,
    toast,
    onResolved: (id) => {
      forget(id);
      celebrate();
      // On the Active tab a resolved pin leaves the stage (from its card too), so Undo
      // mustn't bring its popover back.
      if (tab === "active") setOpenId((current) => (current === id ? null : current));
    },
    // Undo brings a deleted comment back, but not its popover.
    onRemoved: (id) => {
      forget(id);
      setOpenId((current) => (current === id ? null : current));
    },
  });

  /**
   * Someone else's comment (`commentRights`), or one anyone else replied to (D25), asks first
   * and has no Undo; the rest have Undo, which brings their own replies back too.
   */
  const askToDelete = (comment: Comment) => {
    const replies = replyThreads.byComment.get(comment.id) ?? [];
    const forGood = { comment, number: numberOf(comment.id), replyCount: replies.length };
    if (commentRights(comment, viewer).delete === "confirm") {
      moderating.show({ ...forGood, reason: "others" });
    } else if (commentDeleteMode(replies) === "confirm") {
      moderating.show({ ...forGood, reason: "replied" });
    } else deleting.show(comment);
  };

  /**
   * After someone else's comment is deleted, focus goes to the card after it
   * on this tab, else the one before, else the panel's heading: never the page.
   */
  const focusAfterRemoval = (removed: Comment) => {
    const shown = ordered.filter((comment) => comment.status === tab);
    const at = shown.findIndex((comment) => comment.id === removed.id);
    const neighbour = shown[at + 1] ?? shown[at - 1];
    forget(removed.id);
    setOpenId((current) => (current === removed.id ? null : current));
    // Two frames: after the dialog has handed focus back to the card that's leaving.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const card = neighbour
          ? document.querySelector<HTMLElement>(
              `[data-comment-id="${CSS.escape(neighbour.id)}"] [data-card-select]`,
            )
          : null;
        if (card) card.focus();
        else focusPanelHeading();
      }),
    );
  };

  /**
   * A comment a filter now hides leaves the list and the stage, so focus moves on: from a card as
   * after a delete; from the pin's popover, which closes with its pin, to the canvas, as after a
   * resolve there.
   */
  const leaveList = (comment: Comment, from: CommentFrom) => {
    if (from === "card") {
      focusAfterRemoval(comment);
      return;
    }
    setOpenId(null);
    returnFocusToCanvas();
  };

  /**
   * The team's priority change (any member, D10), said out loud, since focus goes back to the
   * More button. One the filter now hides leaves the list (`leaveList`).
   */
  const setPriority = (
    comment: Comment,
    priority: CommentPriority | null,
    from: CommentFrom = "card",
  ) => {
    const saved = commentActions.setPriority(comment.id, priority);
    if (!saved) return;
    if (priority !== (comment.priority ?? null)) {
      announce(priorityChangeNote(numberOf(comment.id), priority));
    }
    if (!showsPriority(priority ?? undefined, priorityFilter)) leaveList(comment, from);
  };

  /**
   * A reaction about to be toggled (D22): taking back the last "Hmm" on a comment while Needs
   * thought is on hides it, so it leaves the list (`leaveList`), as a priority change does. Only
   * the comment's own reactions count, not its replies'.
   */
  const reactionToggled = (
    target: ReactionTarget,
    reaction: ReactionId,
    on: boolean,
    from: CommentFrom,
  ) => {
    const comment = ordered.find((entry) => entry.id === target.commentId);
    if (comment && hidesOnToggle(comment, target, reaction, on, reactionFilter)) {
      leaveList(comment, from);
    }
  };

  /**
   * Assigning (U18): "Assign to me" at once, or AssignDialog. An assignment "Assigned to me" now
   * hides (someone else's) leaves the list (`leaveList`).
   */
  const you = people?.find((person) => person.you)?.key ?? null;
  const assigning = useCommentAssign({
    backend,
    toast,
    numberOf,
    commentOf,
    peopleNow: () => people ?? [],
    shows: (to) => peopleFilter !== "assigned" || to === you,
    onHidden: leaveList,
  });

  /** On the Active tab a resolved pin leaves the stage, so its popover closes with it. */
  const resolveFromPopover = (id: string) => {
    commentActions.resolve(id);
    if (tab !== "active") return;
    setOpenId(null);
    returnFocusToCanvas();
  };

  /**
   * "Move pin" from a comment's More (U13). The menu has just put focus back on its trigger:
   * the card's is where focus returns after; the popover's leaves with the popover, and a
   * phone's card with the sheet, which collapses to show the stage, so those go to the pin.
   */
  const startMove = (comment: Comment, from: CommentFrom) => {
    const trigger = document.activeElement;
    const card = from === "card" && !docked && trigger instanceof HTMLElement;
    pinMove.start(comment, card ? trigger : null);
  };

  return {
    commentActions,
    changeNote,
    announce,
    copyLink,
    askToDelete,
    focusAfterRemoval,
    setPriority,
    reactionToggled,
    resolveFromPopover,
    startMove,
    assigning,
  };
}
