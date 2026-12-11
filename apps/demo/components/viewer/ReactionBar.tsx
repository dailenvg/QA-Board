"use client";

import { AnimatePresence } from "motion/react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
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
import { WhoReacted } from "./WhoReacted";
import { WhoReactedList } from "./WhoReactedList";
import { chipVia, type ReactionVia } from "./use-reaction-actions";
import { useRovingToolbar } from "./use-roving-toolbar";

/** Add's and Who reacted's keys among the toolbar's items, after the chips'. */
const ADD = "add";
const WHO = "who";
const TRAILING = [ADD, WHO] as const;

interface ReactionBarProps {
  target: ReactionTarget;
  reactions: Reactions | undefined;
  /** The comment, or a reply's comment: whether the viewer may react there (`canReactOn`). */
  comment: Pick<Comment, "status">;
  /** What the reactions are on, for the picker's name and the live-region note. */
  subject: ReactionSubject;
  /**
   * The bar is in a pin's popover (U14): it ends with Who reacted while there are reactions, and
   * toggles come from the popover (`leaveList` moves focus on to the canvas, not a card).
   */
  inPopover?: boolean;
  /** On the outer box, such as its margin; the row inside pulls its 44px targets in. */
  className?: string;
}

/**
 * Where focus goes once the bar has nothing left to take it (U6, U12): Who reacted, in a pin's
 * popover, else the popover itself, else the card's select button. Never the page.
 */
function fallbackOf(bar: HTMLElement | null): HTMLElement | null {
  const who = bar?.querySelector<HTMLElement>('[data-testid="who-reacted"]');
  if (who) return who;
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
 * read-only, its chips swap in place and Add (an open picker with it) pops out. In a pin's popover
 * it ends with Who reacted, which stays a Tab stop when the bar is read-only (B4), and whose list
 * opens under the bar; Escape in the bar shuts that list before the popover takes it.
 */
export function ReactionBar({
  target,
  reactions,
  comment,
  subject,
  inPopover = false,
  className = "",
}: ReactionBarProps) {
  const { teamCompany } = useCommentPeople();
  const actions = useReactionContext();
  const interactive = actions?.canReactOn(comment) ?? false;
  const marker: ReactionMarker = { audience: actions?.audience ?? "team", teamCompany };
  const ids = REACTION_IDS.filter((id) => (reactions?.[id]?.count ?? 0) > 0);
  const named = inPopover && ids.length > 0;
  const keys = interactive ? [...ids, ADD, ...(named ? [WHO] : [])] : [];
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
  const namesId = useId();
  const [namesOpen, setNamesOpen] = useState(false);
  // The last reaction goes: so does its list, which shuts as it leaves.
  if (namesOpen && !named) setNamesOpen(false);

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
    actions?.set(target, reaction, on, subject, via, inPopover ? "popover" : "card");

  /** Escape in the bar or its names shuts the list and keeps focus on its button, not the popover. */
  const onEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !namesOpen || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
    event.preventDefault();
    setNamesOpen(false);
    bar.current?.querySelector<HTMLElement>('[data-testid="who-reacted"]')?.focus();
  };

  if (!addShown && ids.length === 0) return null;

  return (
    <div ref={bar} onKeyDown={onEscape} className={className}>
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
              <ReadOnlyReactionChip
                key={id}
                reaction={id}
                summary={summary}
                marker={marker}
                onOpen={inPopover ? undefined : () => actions?.openNames?.(target.commentId)}
              />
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
        {named ? (
          <WhoReacted
            expanded={namesOpen}
            listId={namesId}
            onToggle={() => setNamesOpen((open) => !open)}
            item={interactive ? roving.itemProps(WHO) : undefined}
          />
        ) : null}
      </div>
      <AnimatePresence initial={false}>
        {namesOpen && reactions ? (
          <WhoReactedList key="names" id={namesId} reactions={reactions} marker={marker} />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
