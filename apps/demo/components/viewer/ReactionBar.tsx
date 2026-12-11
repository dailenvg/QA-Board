"use client";

import { AnimatePresence } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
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
 * a group of plain chips with no Tab stop and no Add, and nothing at all without reactions. Turning
 * read-only, its chips swap in place and Add (an open picker with it) pops out.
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
  /** Add is on screen, leaving included: a bar without reactions stays until it's gone. */
  const [addShown, setAddShown] = useState(interactive);
  if (interactive && !addShown) setAddShown(true);

  // Its chips are gone and Add is on its way out: focus there moves on before it's left on the page.
  useLayoutEffect(() => {
    if (interactive || !focusInside.current) return;
    focusInside.current = false;
    const owner = document.activeElement;
    if (owner === null || owner === document.body || bar.current?.contains(owner)) {
      fallbackOf(bar.current)?.focus();
    }
  }, [interactive]);

  const toggle = (reaction: ReactionId, on: boolean, via: ReactionVia) =>
    actions?.set(target, reaction, on, subject, via);

  if (!addShown && ids.length === 0) return null;

  return (
    <div ref={bar} className={className}>
      <div
        role={interactive ? "toolbar" : "group"}
        aria-label={REACTIONS_LABEL}
        data-testid={interactive ? "reaction-bar" : "reaction-bar-read-only"}
        onKeyDown={interactive ? roving.onKeyDown : undefined}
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
        {/* Keyed by mode: the chips swap at once, never popping in again. */}
        <AnimatePresence key={interactive ? "toggles" : "read-only"} initial={false}>
          {ids.map((id) => {
            const summary = reactions?.[id];
            if (!summary) return null;
            return interactive ? (
              <ReactionChip
                key={id}
                reaction={id}
                summary={summary}
                marker={marker}
                item={roving.itemProps(id)}
                onToggle={() => toggle(id, !summary.mine, chipVia(summary))}
              />
            ) : (
              <ReadOnlyReactionChip key={id} reaction={id} summary={summary} marker={marker} />
            );
          })}
        </AnimatePresence>
        <AnimatePresence initial={false} onExitComplete={() => setAddShown(false)}>
          {interactive ? (
            <AddReactionButton
              key={ADD}
              item={roving.itemProps(ADD)}
              pickerLabel={pickerName(subject)}
              reactions={reactions}
              onPick={(reaction, on) => toggle(reaction, on, "pick")}
            />
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
