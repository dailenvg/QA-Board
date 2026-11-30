import type { SearchEmpty } from "./comment-search";
import type { CommentTab } from "./types";

/** The search field's words (§8.1, W1). */
export const COMMENT_SEARCH = {
  region: "Comments",
  label: "Search comments",
  clear: "Clear search",
} as const;

/** The resets offered by the summary line and the empty states (W3): one word for one reset. */
export const SHOW_ALL = "Show all";

const TAB_NAME: Record<CommentTab, string> = { active: "Active", resolved: "Resolved" };

/** A collapsed card's matching replies (U8): "2 matching". */
export function matchingReplies(count: number): string {
  return `${count} matching`;
}

/** Its spoken form, after the reply count: ", 2 matching your search". */
export function matchingRepliesSpoken(count: number): string {
  return `, ${count} matching your search`;
}

/**
 * The viewer's status line while a search is on (U9): "1 comment matches", "4 comments match",
 * "No comments match", then where the scope narrows it (" on page 2"), if it does.
 */
export function searchStatus(count: number, where: string | null): string {
  const matched =
    count === 0
      ? "No comments match"
      : count === 1
        ? "1 comment matches"
        : `${count} comments match`;
  return `${matched}${where ?? ""}`;
}

/** The summary line's count (U11): "3 of 12 comments", "0 of 1 comment". */
export function shownOfTotal(shown: number, total: number): string {
  return `${shown} of ${total} ${total === 1 ? "comment" : "comments"}`;
}

/** What an empty list's button does: clear the search, show the other tab, or show all. */
export type EmptyIntent =
  { kind: "clear-search" } | { kind: "show-tab"; tab: CommentTab } | { kind: "show-all" };

/** One way out of an empty, narrowed list. */
export interface EmptyAction {
  label: string;
  variant: "secondary" | "ghost";
  testId: string;
  intent: EmptyIntent;
}

/** What an empty list says while search or a filter narrows it, and the ways back. */
export interface NarrowedEmpty {
  /** Changes only when the reason does, so typing never replays the state's entrance. */
  kind: string;
  title: string;
  body: string | null;
  actions: readonly EmptyAction[];
}

/** "Show all" (W3), as the summary line and every narrowed empty list offer it. */
export const SHOW_ALL_ACTION: EmptyAction = {
  label: SHOW_ALL,
  variant: "secondary",
  testId: "comments-show-all",
  intent: { kind: "show-all" },
};

const CLEAR_SEARCH_ACTION: EmptyAction = {
  label: COMMENT_SEARCH.clear,
  variant: "secondary",
  testId: "comments-clear-search",
  intent: { kind: "clear-search" },
};

/** "Show 3 in Resolved", "Show 1 in Active". */
function showInTab(count: number, tab: CommentTab): string {
  return `Show ${count} in ${TAB_NAME[tab]}`;
}

/**
 * The empty list's words and actions while a search is on (U10, §8.1), for `tab`, with the
 * trimmed `query` quoted.
 */
export function searchEmptyState(
  empty: SearchEmpty,
  tab: CommentTab,
  query: string,
): NarrowedEmpty {
  if (empty.kind === "filters") {
    return {
      kind: "search-filters",
      title: "No comments match your search and filters",
      body: "Try other words, or show every comment.",
      actions: [SHOW_ALL_ACTION],
    };
  }
  if (empty.kind === "other") {
    return {
      kind: `search-other-${empty.tab}`,
      title: `No ${tab} comments match “${query}”`,
      body: null,
      actions: [
        CLEAR_SEARCH_ACTION,
        {
          label: showInTab(empty.count, empty.tab),
          variant: "ghost",
          testId: "comments-show-other-tab",
          intent: { kind: "show-tab", tab: empty.tab },
        },
      ],
    };
  }
  return {
    kind: "search-none",
    title: `No comments match “${query}”`,
    body: "Check the spelling, or try fewer letters.",
    actions: [CLEAR_SEARCH_ACTION],
  };
}
