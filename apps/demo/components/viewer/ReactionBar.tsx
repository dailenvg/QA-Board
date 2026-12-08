"use client";

import { AnimatePresence } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { REACTION_IDS, type ReactionId, type Reactions } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { Comment } from "@/lib/store/types";
import { AddReactionButton } from "./AddReactionButton";
import { useCommentPeople } from "./comment-people";
import { useReactionContext } from "./reaction-context";
import {
  pickerName,
  REACTIONS_LABEL,
  type ReactionMarker,
  type ReactionSubject,
} from "./reaction-copy";
import { ReactionChip } from "./ReactionChip";
import { ReadOnlyReactionChip } from "./ReadOnlyReactionChip";
import { chipVia, type ReactionVia } from "./use-reaction-actions";
import { useRovingToolbar } from "./use-roving-toolbar";

/** Add's key among the toolbar's items, after the chips'. */
const ADD = "add";
const TRAILING = [ADD] as const;

interface ReactionBarProps {
  target: ReactionTarget;
  reactions: Reactions | undefined;
  /** The comment, or a reply's comment: whether the viewer may react there (`canReactOn`). */
  comment: Pick<Comment, "status">;
  /** What the reactions are on, for the picker's name and the live-region note. */
  subject: ReactionSubject;
  /** On the outer box, such as its margin; the row inside pulls its 44px targets in. */
  className?: string;
}

/**
 * Where focus goes once the bar has nothing left to take it (U6, U12): the pin's popover it sits
 * in, else its card's select button. Never the page.
 */
function fallbackOf(bar: HTMLElement | null): HTMLElement | null {
  const popover = bar?.closest<HTMLElement>('[data-testid="pin-popover"]');
  if (popover) return popover;
  return (
    bar?.closest("[data-comment-id]")?.querySelector<HTMLElement>("[data-card-select]") ?? null
  );
}

/**
 * A comment's or a reply's reactions (U1): its chips in set order, then Add, in one toolbar with
 * one Tab stop. Read-only (`canReactOn` false: a guest's closed link, or a resolved comment), it's
 * a group of plain chips with no Tab stop and no Add, and nothing at all without reactions.
 */
export function ReactionBar({
  target,
  reactions,
  comment,
  subject,
  className = "",
}: ReactionBarProps) {
  const { teamCompany } = useCommentPeople();
  const actions = useReactionContext();
  const interactive = actions?.canReactOn(comment) ?? false;
  const marker: ReactionMarker = { audience: actions?.audience ?? "team", teamCompany };
  const ids = REACTION_IDS.filter((id) => (reactions?.[id]?.count ?? 0) > 0);
  const keys = interactive ? [...ids, ADD] : [];
  const bar = useRef<HTMLDivElement>(null);
  const roving = useRovingToolbar(keys, {
    trailing: TRAILING,
    fallback: () => fallbackOf(bar.current),
  });
  /** Focus was in the toolbar: it moves on if the bar turns read-only under it (U6). */
  const focusInside = useRef(false);

  useLayoutEffect(() => {
    if (interactive || !focusInside.current) return;
    focusInside.current = false;
    const owner = document.activeElement;
    if (owner === null || owner === document.body) fallbackOf(bar.current)?.focus();
  }, [interactive]);

  const toggle = (reaction: ReactionId, on: boolean, via: ReactionVia) =>
    actions?.set(target, reaction, on, subject, via);

  if (!interactive && ids.length === 0) return null;

  return (
    <div ref={bar} className={className}>
      {interactive ? (
        <div
          role="toolbar"
          aria-label={REACTIONS_LABEL}
          data-testid="reaction-bar"
          onKeyDown={roving.onKeyDown}
          onFocus={() => {
            focusInside.current = true;
          }}
          onBlur={(event) => {
            roving.onBlur(event);
            if (!event.currentTarget.contains(event.relatedTarget)) {
              focusInside.current = false;
            }
          }}
          className="-my-1.5 flex flex-wrap items-center gap-x-2"
        >
          <AnimatePresence initial={false}>
            {ids.map((id) => {
              const summary = reactions?.[id];
              return summary ? (
                <ReactionChip
                  key={id}
                  reaction={id}
                  summary={summary}
                  marker={marker}
                  item={roving.itemProps(id)}
                  onToggle={() => toggle(id, !summary.mine, chipVia(summary))}
                />
              ) : null;
            })}
          </AnimatePresence>
          <AddReactionButton
            item={roving.itemProps(ADD)}
            pickerLabel={pickerName(subject)}
            reactions={reactions}
            onPick={(reaction, on) => toggle(reaction, on, "pick")}
          />
        </div>
      ) : (
        <div
          role="group"
          aria-label={REACTIONS_LABEL}
          data-testid="reaction-bar-read-only"
          className="-my-1.5 flex flex-wrap items-center gap-x-2"
        >
          <AnimatePresence initial={false}>
            {ids.map((id) => {
              const summary = reactions?.[id];
              return summary ? (
                <ReadOnlyReactionChip key={id} reaction={id} summary={summary} marker={marker} />
              ) : null;
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
