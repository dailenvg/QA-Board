import { PRIORITY_LABEL } from "@/lib/store/priority";
import type { Comment, CommentPriority } from "@/lib/store/types";
import type { PeopleFilter } from "./people-view";
import { loveCount, type ReactionFilter } from "./reaction-view";

/**
 * How the panel orders its comments: by pin number (the default), by priority (D11), or by how
 * many people love them (D22).
 */
export type CommentSort = "pin" | "priority" | "loved";

/** Which comments the panel and the stage show: all, one priority's, or those without one. */
export type PriorityFilter = "all" | CommentPriority | "none";

/** The panel's "Sort and filter" choice: view state only, never saved, never renumbering pins. */
export interface CommentView {
  sort: CommentSort;
  filter: PriorityFilter;
  /**
   * The People group (team view only): everyone's comments, or those assigned to or mentioning
   * the viewer.
   */
  people: PeopleFilter;
  /** The Reactions group: every comment, or those that need thought (a "Hmm" on them). */
  reaction: ReactionFilter;
}

export const DEFAULT_VIEW: CommentView = {
  sort: "pin",
  filter: "all",
  people: "everyone",
  reaction: "any",
};

export const SORT_LABEL: Record<CommentSort, string> = {
  pin: "Pin number",
  priority: "Priority",
  loved: "Most loved",
};

export const FILTER_LABEL: Record<PriorityFilter, string> = {
  all: "All priorities",
  must: PRIORITY_LABEL.must,
  should: PRIORITY_LABEL.should,
  nit: PRIORITY_LABEL.nit,
  none: "No priority",
};

/** Whether the view is changed from the default, so its button says so. */
export function isDefaultView({ sort, filter, people, reaction }: CommentView): boolean {
  return (
    sort === DEFAULT_VIEW.sort &&
    filter === DEFAULT_VIEW.filter &&
    people === DEFAULT_VIEW.people &&
    reaction === DEFAULT_VIEW.reaction
  );
}

/** Whether a comment with `priority` (missing for none) shows under `filter`. */
export function showsPriority(
  priority: CommentPriority | undefined,
  filter: PriorityFilter,
): boolean {
  if (filter === "all") return true;
  return filter === "none" ? priority === undefined : priority === filter;
}

/** The comments `filter` shows, in the order given; the same list when it shows all. */
export function filterByPriority<T extends Pick<Comment, "priority">>(
  comments: readonly T[],
  filter: PriorityFilter,
): readonly T[] {
  return filter === "all"
    ? comments
    : comments.filter((comment) => showsPriority(comment.priority, filter));
}

const RANK: Record<CommentPriority, number> = { must: 0, should: 1, nit: 2 };

/** Must fix first, then Should fix, then Nit, then none (D11). */
const rank = (priority: CommentPriority | undefined) =>
  priority === undefined ? 3 : RANK[priority];

/**
 * The comments in `sort` order: as given for pin number (they come in pin
 * order), or Must fix, Should fix, Nit, none, each in pin order (D11), or the most loved
 * first (D22), those with the same count, and those nobody loved, in pin order: when
 * each was made (`order`, `pinOrder`), across clients' numbers and the team's
 * T numbers alike. Pin numbers never change.
 */
export function sortComments<T extends Pick<Comment, "id" | "priority" | "reactions">>(
  comments: readonly T[],
  sort: CommentSort,
  order: ReadonlyMap<string, number>,
): readonly T[] {
  if (sort === "pin") return comments;
  const number = (comment: T) => order.get(comment.id) ?? 0;
  const by =
    sort === "loved"
      ? (a: T, b: T) => loveCount(b) - loveCount(a)
      : (a: T, b: T) => rank(a.priority) - rank(b.priority);
  return [...comments].sort((a, b) => by(a, b) || number(a) - number(b));
}

/**
 * What screen readers hear once a priority is changed from a comment's More menu, where focus
 * goes back to the More button and the new chip isn't read: "Comment 3 marked Must fix." or
 * "Comment 3 has no priority now."
 */
export function priorityChangeNote(number: string, priority: CommentPriority | null): string {
  return priority
    ? `Comment ${number} marked ${PRIORITY_LABEL[priority]}.`
    : `Comment ${number} has no priority now.`;
}

/** The empty list's line under `filteredOutTitle`'s. */
export const FILTERED_OUT_BODY = "Change the filter to see the rest.";

/** The empty list's title when the filter hides every comment on the tab. */
export function filteredOutTitle(filter: Exclude<PriorityFilter, "all">): string {
  return filter === "none"
    ? "No comments without a priority here"
    : `No ${PRIORITY_LABEL[filter]} comments here`;
}
