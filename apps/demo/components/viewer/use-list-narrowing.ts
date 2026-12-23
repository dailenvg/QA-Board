import type { RefObject } from "react";
import { BREAKPOINT_LABEL, type Breakpoint } from "@/lib/store/breakpoints";
import { countComments, type CommentCounts } from "@/lib/store/status";
import type { Comment } from "@/lib/store/types";
import type { BreakpointScope } from "./BreakpointFilter";
import { searchEmpty, type CommentMatches } from "./comment-search";
import {
  searchEmptyState,
  searchStatus,
  type EmptyIntent,
  type NarrowedEmpty,
} from "./comment-search-copy";
import type { PageFilterScope, PageScope } from "./PageFilter";
import { filteredOutState } from "./filtered-out-state";
import type { PeopleFilter } from "./people-view";
import type { CommentView } from "./priority-view";
import type { ReactionFilter } from "./reaction-view";
import type { CommentTab } from "./types";
import { useSettledAnnouncement, type useCommentSearch } from "./use-comment-search";

interface ListNarrowingOptions {
  tab: CommentTab;
  changeTab: (tab: CommentTab) => void;
  search: ReturnType<typeof useCommentSearch>;
  /** Every priority, everyone's comments and every reaction again; the sort stays. */
  clearFilters: () => void;
  priorityFilter: CommentView["filter"];
  /** The People filter as it narrows the list: Everyone when there's nobody to filter by. */
  peopleFilter: PeopleFilter;
  reactionFilter: ReactionFilter;
  /** Null without a search. */
  matches: CommentMatches | null;
  scoped: readonly Comment[];
  searched: readonly Comment[];
  listed: readonly Comment[];
  listedCounts: CommentCounts;
  /** "This page / All pages", where comments are on several pages; null otherwise. */
  pageFilter: PageFilterScope | null;
  severalBreakpoints: boolean;
  pageScope: PageScope;
  breakpointScope: BreakpointScope;
  breakpoint: Breakpoint;
  listRef: RefObject<HTMLUListElement | null>;
  searchRef: RefObject<HTMLInputElement | null>;
}

/**
 * When the search, the People, priority or Reactions filter narrows the list: "Show all" and the
 * empty list's button, which step back out of it with focus kept in view, and the words that say
 * how far it is narrowed (the live region's line, and why an empty tab is empty). The live region's
 * line is settled here, in a hook the viewer calls, so a phone's sheet unmounting its children
 * can't make a remount skip announcing it.
 */
export function useListNarrowing({
  tab,
  changeTab,
  search,
  clearFilters,
  priorityFilter,
  peopleFilter,
  reactionFilter,
  matches,
  scoped,
  searched,
  listed,
  listedCounts,
  pageFilter,
  severalBreakpoints,
  pageScope,
  breakpointScope,
  breakpoint,
  listRef,
  searchRef,
}: ListNarrowingOptions) {
  /** Focus on the list's first card, two frames on: once it holds what was hidden. */
  const focusFirstCard = () =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        listRef.current?.querySelector<HTMLElement>("[data-card-select]")?.focus(),
      ),
    );

  /**
   * "Show all" (W3): no search, every priority, everyone's comments and every reaction again; the
   * sort stays.
   * From an empty list, focus goes to its first card; from the summary line, which leaves with
   * it, to the field.
   */
  const showAll = (focus: "list" | "field") => {
    search.setQuery("");
    clearFilters();
    if (focus === "list") focusFirstCard();
    else searchRef.current?.focus();
  };

  /** "Clear search" in an empty list: every comment the filters show, focus back in the field. */
  const clearSearch = () => {
    search.setQuery("");
    searchRef.current?.focus();
  };

  /** A narrowed empty list's button: Clear search, "Show 3 in Resolved" (the search kept), Show all. */
  const onEmptyAction = (intent: EmptyIntent) => {
    if (intent.kind === "clear-search") clearSearch();
    else if (intent.kind === "show-all") showAll("list");
    else {
      changeTab(intent.tab);
      focusFirstCard();
    }
  };

  /** How many comments the list holds, for the scope filters' live region. */
  const listedSummary = listed.length === 1 ? "1 comment" : `${listed.length} comments`;
  /** Where the scope filters narrow the list to, as the live region says it; null for all. */
  const listedWhere =
    pageFilter && pageScope === "page"
      ? ` on ${pageFilter.spoken}`
      : severalBreakpoints && breakpointScope === "breakpoint"
        ? ` on ${BREAKPOINT_LABEL[breakpoint]}`
        : null;
  const prioritized = priorityFilter !== "all";
  const peopleOn = peopleFilter !== "everyone";
  const reactionOn = reactionFilter !== "any";
  /** A filter beside the search narrows the list (People, priority or Reactions). */
  const filtered = prioritized || peopleOn || reactionOn;
  /**
   * The live region's line: "{n} comments match" while a search is on (U9), else "{n} comments
   * shown" while the People or priority filter is on.
   */
  const listedAnnouncement = matches
    ? searchStatus(listed.length, listedWhere)
    : filtered
      ? `${listedSummary} shown${listedWhere ?? ""}`
      : listedWhere
        ? `${listedSummary}${listedWhere}`
        : "";
  const spokenListed = useSettledAnnouncement(listedAnnouncement);
  /** Search or a filter narrows the list: the summary line says how far (U11). */
  const narrowed = matches !== null || filtered;
  // While a search is on, an empty tab says why and offers the way back (U10). Without one, it
  // says the filters hid its comments only when they did: else the usual empty state.
  const filteredOut: NarrowedEmpty | null = matches
    ? searchEmptyState(
        searchEmpty(tab, countComments(searched), listedCounts, filtered),
        tab,
        search.applied,
      )
    : filteredOutState(tab, scoped, listed, priorityFilter, peopleFilter, reactionFilter);

  return { showAll, onEmptyAction, spokenListed, narrowed, filteredOut };
}
