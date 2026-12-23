"use client";

import { AnimatePresence } from "motion/react";
import type { RefObject } from "react";
import type { CommentPriority } from "@/lib/store/types";
import { Composer } from "./Composer";
import type { MentionPick } from "./mention-picks";
import type { Draft, PinPoint } from "./types";

export interface DraftComposerProps {
  /** The draft on the stage; null for none, or while a pin is being moved. */
  draft: Draft | null;
  /** Where its pin is now, when that isn't where it was placed (`Composer`). */
  at?: PinPoint;
  /** Its pin isn't on the stage: it stands in the corner (`Composer`). */
  floating?: boolean;
  authorName: string | null;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  onDraftChange: (body: string) => void;
  onDraftAuthorChange: (author: string) => void;
  onDraftPriorityChange: (priority: CommentPriority | undefined) => void;
  /** The team's composer only: its "Team only" switch (057). */
  onDraftTeamOnlyChange?: (teamOnly: boolean) => void;
  /** The team's: the people picked to mention in the draft (`Draft.mentionPicks`). */
  onDraftMentionPicksChange?: (picks: MentionPick[]) => void;
  onDraftSubmit: (body: string, author: string) => void;
  onDraftCancel: () => void;
  /** Docked on a phone: the composer's box once it's open (`Composer`). */
  onDock?: (box: DOMRect) => void;
}

/**
 * The draft's composer, on any stage (`CanvasLayer`, `LiveDraft`). Keyed by the draft: a click
 * while the last composer fades out mounts a fresh one (its own state and focus) instead of
 * reviving the leaving one. A retry keeps the draft.
 */
export function DraftComposer({
  draft,
  at,
  floating,
  authorName,
  composerRef,
  onDraftChange,
  onDraftAuthorChange,
  onDraftPriorityChange,
  onDraftTeamOnlyChange,
  onDraftMentionPicksChange,
  onDraftSubmit,
  onDraftCancel,
  onDock,
}: DraftComposerProps) {
  return (
    <AnimatePresence>
      {draft ? (
        <div key={draft.commentId}>
          <Composer
            draft={draft}
            at={at}
            floating={floating}
            authorName={authorName}
            textareaRef={composerRef}
            onChange={onDraftChange}
            onAuthorChange={onDraftAuthorChange}
            onPriorityChange={onDraftPriorityChange}
            onTeamOnlyChange={onDraftTeamOnlyChange}
            onMentionPicksChange={onDraftMentionPicksChange}
            onSubmit={onDraftSubmit}
            onCancel={onDraftCancel}
            onDock={onDock}
          />
        </div>
      ) : null}
    </AnimatePresence>
  );
}
