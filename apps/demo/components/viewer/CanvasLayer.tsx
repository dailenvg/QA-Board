"use client";

import { AnimatePresence } from "motion/react";
import type { ReactNode, Ref, RefObject } from "react";
import type { PinNumber } from "@/lib/store/pin-numbers";
import { PRIORITY_LABEL } from "@/lib/store/priority";
import type { Comment, CommentPriority } from "@/lib/store/types";
import { CommentOverlay } from "./CommentOverlay";
import { Composer } from "./Composer";
import { Pin } from "./Pin";
import type { MentionPick } from "./mention-picks";
import { PinGhost } from "./PinGhost";
import { PinMoveOverlay } from "./PinMoveOverlay";
import type { Draft, PinPoint, ViewerMode } from "./types";
import type { PinDragHandlers } from "./use-pin-drag";
import type { PinLift } from "./use-pin-move";

interface CanvasLayerProps {
  /** The pins to draw: this surface's comments shown on the current tab. */
  comments: readonly Comment[];
  numbers: ReadonlyMap<string, PinNumber>;
  mode: ViewerMode;
  selectedId: string | null;
  /** The comment whose popover is open, and that popover's element id. */
  openId: string | null;
  popoverId: string;
  /** The open pin's popover (`PinPopover`); never shown while a draft is being written. */
  popover: ReactNode;
  draft: Draft | null;
  authorName: string | null;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  overlayRef: Ref<HTMLDivElement>;
  onSelect: (id: string) => void;
  onPlace: (point: PinPoint) => void;
  onExitComment: () => void;
  onDraftChange: (body: string) => void;
  onDraftAuthorChange: (author: string) => void;
  onDraftPriorityChange: (priority: CommentPriority | undefined) => void;
  /** The team's composer only: its "Team only" switch (057). */
  onDraftTeamOnlyChange?: (teamOnly: boolean) => void;
  /** The team's: the people picked to mention in the draft (`Draft.mentionPicks`). */
  onDraftMentionPicksChange?: (picks: MentionPick[]) => void;
  onDraftSubmit: (body: string, author: string) => void;
  onDraftCancel: () => void;
  /** The pin lifted from the stage, dragged or in move mode (U12, U13); null for none. */
  lift: PinLift | null;
  /** A pin's drag, where its comment may move (`canMove`); undefined where it can't. */
  dragOf: (comment: Comment) => PinDragHandlers | undefined;
  /** Move mode's layer: the pin's preview goes there, and Save or Cancel ends it. */
  onMoveStep: (to: PinPoint) => void;
  onMoveSave: () => void;
  onMoveCancel: () => void;
}

/**
 * "Comment 3 by Ana", or "Comment T1 by Ana, team only", then ", resolved" and ", must fix" as
 * they apply.
 */
function pinLabel(number: string, { author, status, priority, teamOnly }: Comment): string {
  const team = teamOnly ? ", team only" : "";
  const resolved = status === "resolved" ? ", resolved" : "";
  return `Comment ${number} by ${author}${team}${resolved}${priority ? `, ${spoken(priority)}` : ""}`;
}

const spoken = (priority: CommentPriority) => PRIORITY_LABEL[priority].toLowerCase();

/**
 * Everything drawn over the preview. Pins never block the page in Browse mode;
 * the click catcher only exists in Comment mode. A pin opens its comment's
 * popover beside it. A lifted pin (dragged, or moved from More) leaves a ghost
 * where it was and dims the others; in move mode, the move layer takes the
 * click catcher's place, and the pin shows at its preview.
 */
export function CanvasLayer({
  comments,
  numbers,
  mode,
  selectedId,
  openId,
  popoverId,
  popover,
  draft,
  authorName,
  composerRef,
  overlayRef,
  onSelect,
  onPlace,
  onExitComment,
  onDraftChange,
  onDraftAuthorChange,
  onDraftPriorityChange,
  onDraftTeamOnlyChange,
  onDraftMentionPicksChange,
  onDraftSubmit,
  onDraftCancel,
  lift,
  dragOf,
  onMoveStep,
  onMoveSave,
  onMoveCancel,
}: CanvasLayerProps) {
  const moving = lift?.kind === "move" ? lift : null;
  const lifted = lift ? comments.find((comment) => comment.id === lift.id) : undefined;
  return (
    <div className="pointer-events-none absolute inset-0 rounded-[inherit]">
      {moving && lifted ? (
        <PinMoveOverlay
          key={moving.started}
          number={moving.number}
          at={moving.at}
          moved={moving.at.x !== moving.from.x || moving.at.y !== moving.from.y}
          onMove={onMoveStep}
          onSave={onMoveSave}
          onCancel={onMoveCancel}
        />
      ) : mode === "comment" ? (
        <div className="pointer-events-auto absolute inset-0">
          <CommentOverlay ref={overlayRef} onPlace={onPlace} onExit={onExitComment} />
        </div>
      ) : null}
      <AnimatePresence>
        {lifted ? <PinGhost key={`ghost-${lifted.id}`} at={lifted} /> : null}
      </AnimatePresence>
      <AnimatePresence>
        {comments.map((comment) => {
          const number = numbers.get(comment.id)?.label ?? "";
          const resolved = comment.status === "resolved";
          const preview = moving?.id === comment.id ? moving.at : comment;
          return (
            <Pin
              key={comment.id}
              id={comment.id}
              number={number}
              x={preview.x}
              y={preview.y}
              tone={resolved ? "resolved" : "active"}
              author={comment.author}
              priority={comment.priority}
              teamOnly={comment.teamOnly === true}
              selected={comment.id === selectedId}
              expanded={comment.id === openId}
              popoverId={popoverId}
              label={pinLabel(number, comment)}
              onSelect={() => onSelect(comment.id)}
              drag={moving ? undefined : dragOf(comment)}
              moving={moving?.id === comment.id}
              dimmed={lift !== null && lift.id !== comment.id}
            />
          );
        })}
        {draft ? (
          <Pin
            key="draft"
            number={null}
            x={draft.x}
            y={draft.y}
            tone={draft.error ? "unsent" : "draft"}
            teamOnly={draft.teamOnly === true}
            label={draft.error ? "Unsent comment position" : "New comment position"}
          />
        ) : null}
      </AnimatePresence>
      <AnimatePresence>{draft || lift ? null : popover}</AnimatePresence>
      <AnimatePresence>
        {draft && !moving ? (
          // Keyed by the draft: a click while the last composer fades out mounts a fresh one
          // (its own state and focus) instead of reviving the leaving one. A retry keeps the draft.
          <div key={draft.commentId}>
            <Composer
              draft={draft}
              authorName={authorName}
              textareaRef={composerRef}
              onChange={onDraftChange}
              onAuthorChange={onDraftAuthorChange}
              onPriorityChange={onDraftPriorityChange}
              onTeamOnlyChange={onDraftTeamOnlyChange}
              onMentionPicksChange={onDraftMentionPicksChange}
              onSubmit={onDraftSubmit}
              onCancel={onDraftCancel}
            />
          </div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
