import type { Comment } from "@/lib/store/types";
import type { DialogState } from "@/lib/use-dialog-state";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { ToastInput } from "../ui/ToastProvider";
import { DeleteOthersCommentDialog, type ForGoodComment } from "./DeleteOthersCommentDialog";
import { DeleteOthersReplyDialog } from "./DeleteOthersReplyDialog";
import { GetInfoDialog } from "./GetInfoDialog";
import { TeamOnlyConfirm } from "./TeamOnlyConfirm";
import type { useCommentActions } from "./use-comment-actions";
import type { useGetInfo } from "./use-get-info";
import type { useTeamOnlyChange } from "./use-team-only-change";
import type { useViewerThreads } from "./use-viewer-threads";

interface ViewerDialogsProps {
  /** A comment asked to be deleted: the plain confirmation, with an Undo after. */
  deleting: DialogState<Comment>;
  /** Someone else's comment, or one replied to, asked to be deleted: no Undo. */
  moderating: DialogState<ForGoodComment>;
  inspecting: ReturnType<typeof useGetInfo>["inspecting"];
  commentActions: Pick<ReturnType<typeof useCommentActions>, "remove">;
  replyThreads: Pick<ReturnType<typeof useViewerThreads>, "byComment" | "moderating">;
  teamOnlyChange: Pick<ReturnType<typeof useTeamOnlyChange>, "asking" | "confirm">;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
  /** The project is shared: "Team only" says what it does to the link. */
  linked: boolean;
  /** The workspace owner's name, as the delete dialogs for others' comments and replies name them. */
  ownerName: string | null;
  /** Called after someone else's comment is deleted, for where focus goes next. */
  onDeletedOthers: (comment: Comment) => void;
  toast: (toast: ToastInput) => void;
}

/**
 * The viewer's dialogs: delete, "Team only", Get info, and the owner's deletes of other people's
 * comments and replies. A fragment, so they stay the last children of the viewer's root.
 */
export function ViewerDialogs({
  deleting,
  moderating,
  inspecting,
  commentActions,
  replyThreads,
  teamOnlyChange,
  numberOf,
  linked,
  ownerName,
  onDeletedOthers,
  toast,
}: ViewerDialogsProps) {
  return (
    <>
      <ConfirmDialog
        open={deleting.open}
        onClose={deleting.close}
        title={
          deleting.payload ? `Delete comment ${numberOf(deleting.payload.id)}?` : "Delete comment?"
        }
        description="The comment and its pin will be removed. You'll have a few seconds to undo it."
        confirmLabel="Delete comment"
        onConfirm={() => {
          const target = deleting.payload;
          deleting.close();
          if (target) commentActions.remove(target, replyThreads.byComment.get(target.id));
        }}
      />
      <TeamOnlyConfirm
        asking={teamOnlyChange.asking}
        numberOf={numberOf}
        keptBack={(commentId) =>
          (replyThreads.byComment.get(commentId) ?? []).filter((reply) => reply.teamOnly).length
        }
        linked={linked}
        onConfirm={teamOnlyChange.confirm}
      />
      <GetInfoDialog
        open={inspecting.open}
        subject={inspecting.payload?.subject ?? null}
        onClose={inspecting.close}
      />
      <DeleteOthersCommentDialog
        open={moderating.open}
        target={moderating.payload}
        ownerName={ownerName}
        onClose={moderating.close}
        onDeleted={onDeletedOthers}
        toast={toast}
      />
      <DeleteOthersReplyDialog
        open={replyThreads.moderating.open}
        reply={replyThreads.moderating.payload?.reply ?? null}
        ownerName={ownerName}
        onClose={replyThreads.moderating.close}
        onDeleted={() => replyThreads.moderating.payload?.afterRemoval()}
        toast={toast}
      />
    </>
  );
}
