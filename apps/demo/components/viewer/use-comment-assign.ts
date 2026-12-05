import type { Result } from "@/lib/store/store";
import type { Comment } from "@/lib/store/types";
import { useDialogState } from "@/lib/use-dialog-state";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { NOT_A_MEMBER, SAVE_FAILED } from "@/lib/workspace-client/mutations";
import type { Person } from "@/lib/workspace/types";
import type { ToastInput } from "../ui/ToastProvider";
import { ASSIGN_COPY as COPY } from "./assign-copy";
import type { CommentFrom } from "./types";

/** The refusals AssignDialog shows itself, keeping the pick: Try again, or pick someone else. */
export const DIALOG_ERRORS: ReadonlySet<string> = new Set([SAVE_FAILED, NOT_A_MEMBER]);

interface AssignmentsOptions {
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
  /** The comment as the store has it now, read when an Undo or a Retry is pressed. */
  commentOf: (id: string) => Comment | undefined;
  /** The workspace's people as of now, to name an assignee in a toast. */
  peopleNow: () => readonly Person[];
}

/** How a change is said: at once, once a Retry has it, or never (an Undo, which needs no word). */
type Telling = "now" | "once-saved" | "never";

/**
 * Assigning comments (U18, §8.5): at once, then a toast naming the comment and who it's assigned
 * to, with Undo, which puts the one before back, quietly. A save the server refuses is rolled
 * back: one that failed to reach it says so with Retry ("Couldn't change the assignee."), any
 * other (the comment is gone, the assignee left) says why, without. The toast region is the live
 * region: nothing else speaks.
 */
export function assignments({
  backend,
  toast,
  numberOf,
  commentOf,
  peopleNow,
}: AssignmentsOptions) {
  /** "Comment 4 assigned to Dana Smith", "…assigned to you", or "Comment 4 unassigned". */
  function said(id: string, to: string | null): string {
    const number = numberOf(id);
    if (to === null) return COPY.unassignedToast(number);
    const person = peopleNow().find((entry) => entry.key === to);
    if (person?.you) return COPY.assignedYou(number);
    return COPY.assigned(number, person?.name ?? "");
  }

  /** The toast for `id` now assigned to `to`, whose Undo goes back to `from`. */
  function announce(id: string, to: string | null, from: string | null) {
    toast({
      message: said(id, to),
      action: { label: COPY.undo, onAction: () => back(id, from) },
    });
  }

  function failed(result: Extract<Result, { ok: false }>, retry: () => void) {
    toast(
      result.error === SAVE_FAILED
        ? {
            tone: "error",
            message: COPY.changeFailed,
            action: { label: COPY.retry, onAction: retry },
          }
        : { tone: "error", message: result.error },
    );
  }

  /**
   * Assigns `comment` to `to` from More ("Assign to me", an Undo, a Retry): no dialog to wait.
   * `restore` for an Undo (and its Retry): the server emails nobody about it (D34).
   */
  function assign(comment: Comment, to: string | null, telling: Telling = "now", restore = false) {
    const from = comment.assignee ?? null;
    if (from === to) return;
    void backend.setCommentAssignee(comment.id, to, restore).then((result) => {
      if (result.ok) {
        if (telling === "once-saved") announce(comment.id, to, from);
        return;
      }
      failed(result, () => {
        const now = commentOf(comment.id);
        if (now) assign(now, to, "once-saved", restore);
      });
    });
    if (telling === "now") announce(comment.id, to, from);
  }

  /** Undo: back to `from`, from whoever it's assigned to now, as a restore (no email, D34). */
  function back(id: string, from: string | null) {
    const comment = commentOf(id);
    if (comment) assign(comment, from, "never", true);
  }

  /**
   * AssignDialog's save: resolves once the server has it, and only then says so (with Undo), as
   * the dialog closes. A refusal is the dialog's to show; nothing is said here.
   */
  async function confirm(comment: Comment, to: string | null): Promise<Result> {
    const from = comment.assignee ?? null;
    if (from === to) return { ok: true, value: undefined };
    const result = await backend.setCommentAssignee(comment.id, to);
    if (result.ok) announce(comment.id, to, from);
    return result;
  }

  return { assign, confirm };
}

/** AssignDialog open on a comment, by its id, where it was asked for, and when (its session). */
export interface AssignAsk {
  id: string;
  from: CommentFrom;
  opened: number;
}

interface CommentAssignOptions extends AssignmentsOptions {
  /**
   * After an assignment the People filter now hides (Assigned to me, and it's someone else's):
   * the comment leaves the list, so focus moves on from where it was asked for.
   */
  onHidden: (comment: Comment, from: CommentFrom) => void;
  /** Whether the list still shows a comment assigned to `to`. */
  shows: (to: string | null) => boolean;
}

/**
 * Assigning from a comment's More (U18): "Assign to me" at once, or "Assign…" / "Reassign…",
 * which opens AssignDialog (`asking`), its save waiting for the server.
 */
export function useCommentAssign({ onHidden, shows, ...options }: CommentAssignOptions) {
  const asking = useDialogState<AssignAsk>();
  const { assign, confirm } = assignments(options);
  /** The comment the dialog is on, as the store has it now; null once it's gone. */
  const assigned = asking.payload ? (options.commentOf(asking.payload.id) ?? null) : null;
  // A comment deleted while it's being assigned (here, in another tab) takes the dialog with it.
  if (asking.open && !assigned) asking.close();
  const leave = (comment: Comment, to: string | null, from: CommentFrom) => {
    if (!shows(to)) onHidden(comment, from);
  };

  return {
    asking,
    assigned,
    /** "Assign to me": the viewer's own key (`you`). */
    assignToMe: (comment: Comment, you: string, from: CommentFrom) => {
      assign(comment, you);
      leave(comment, you, from);
    },
    /** "Assign…" / "Reassign…": the dialog, on this comment. */
    open: (comment: Comment, from: CommentFrom) =>
      asking.show({ id: comment.id, from, opened: Date.now() }),
    /**
     * The dialog's Assign: once saved, it closes, and a comment the filter now hides moves on. A
     * save that failed to reach the server, or named someone who left, stays for the dialog to
     * say (`DIALOG_ERRORS`); any other refusal (the comment is gone) closes it and says why.
     */
    save: async (comment: Comment, to: string | null): Promise<Result> => {
      const result = await confirm(comment, to);
      if (result.ok) {
        asking.close();
        leave(comment, to, asking.payload?.from ?? "card");
      } else if (!DIALOG_ERRORS.has(result.error)) {
        asking.close();
        options.toast({ tone: "error", message: result.error });
      }
      return result;
    },
  };
}
