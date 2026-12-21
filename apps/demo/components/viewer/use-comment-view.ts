import { useState } from "react";
import type { PeopleFilter } from "./people-view";
import { DEFAULT_VIEW, type CommentView } from "./priority-view";
import type { ReactionFilter } from "./reaction-view";

interface CommentViewOptions {
  /** The comments panel is the docked sheet (phones and tablets). */
  docked: boolean;
  setSheetOpen: (open: boolean) => void;
}

/**
 * The comment list's sort and filters. Each filter can be set on its own (a comment link widens
 * one, a posted draft clears what would hide it), or all of them cleared at once.
 */
export function useCommentView({ docked, setSheetOpen }: CommentViewOptions) {
  /** "Sort and filter": for this visit only; pin numbers never change with it. */
  const [commentView, setCommentView] = useState<CommentView>(DEFAULT_VIEW);
  const priorityFilter = commentView.filter;

  const setFilter = (filter: CommentView["filter"]) =>
    setCommentView((current) => ({ ...current, filter }));
  const setPeople = (people: PeopleFilter) => setCommentView((current) => ({ ...current, people }));
  const setReaction = (reaction: ReactionFilter) =>
    setCommentView((current) => ({ ...current, reaction }));
  /** Every priority, everyone's comments and every reaction again; the sort stays. */
  const clearFilters = () =>
    setCommentView((current) => ({
      ...current,
      filter: "all",
      people: "everyone",
      reaction: "any",
    }));

  /** "Sort and filter": on a phone, a collapsed sheet opens to show the result, as a tab does. */
  const changeView = (next: CommentView) => {
    setCommentView(next);
    if (docked) setSheetOpen(true);
  };

  return {
    commentView,
    priorityFilter,
    setFilter,
    setPeople,
    setReaction,
    clearFilters,
    changeView,
  };
}
