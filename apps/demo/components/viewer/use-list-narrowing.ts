import type { RefObject } from "react";
import { BREAKPOINT_LABEL, type Breakpoint } from "@/lib/store/breakpoints";
import { countComments, type CommentCounts } from "@/lib/store/status";
import type { Comment } from "@/lib/store/types";
import type { BreakpointScope } from "./BreakpointFilter";
import { searchEmpty, type CommentMatches } from "./comment-search";
import {
  SHOW_ALL_ACTION,
  searchEmptyState,
  searchStatus,
  type EmptyIntent,
  type NarrowedEmpty,
} from "./comment-search-copy";
import type { PageScope } from "./PageFilter";
import {
  FILTERED_OUT_BODY,
  filteredOutTitle,
  showsPriority,
  type CommentView,
} from "./priority-view";
import type { CommentTab } from "./types";
import { useSettledAnnouncement, type useCommentSearch } from "./use-comment-search";
import type { ViewerPage } from "./use-viewer-page";

interface ListNarrowingOptions {
  tab: CommentTab;
  changeTab: (tab: CommentTab) => void;
  search: ReturnType<typeof useCommentSearch>;
  setFilter: (filter: CommentView["filter"]) => void;
  priorityFilter: CommentView["filter"];
  /** Null without a search. */
  matches: CommentMatches | null;
  scoped: readonly Comment[];
  searched: readonly Comment[];
  listed: readonly Comment[];
  listedCounts: CommentCounts;
  pages: ViewerPage;
  severalPages: boolean;
  severalBreakpoints: boolean;
  pageScope: PageScope;
  breakpointScope: BreakpointScope;
  breakpoint: Breakpoint;
  listRef: RefObject<HTMLUListElement | null>;
  searchRef: RefObject<HTMLInputElement | null>;
}

/**
 * When the search or the priority filter narrows the list: "Show all" and the empty list's
 * button, which step back out of it with focus kept in view, and the words that say how far it
 * is narrowed (the live region's line, and why an empty tab is empty). The live region's line
 * is settled here, in a hook the viewer calls, so a phone's sheet unmounting its children
 * can't make a remount skip announcing it.
 */
export function useListNarrowing({
  tab,
  changeTab,
  search,
  setFilter,
  priorityFilter,
  matches,
  scoped,
  searched,
  listed,
  listedCounts,
  pages,
  severalPages,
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
   * "Show all" (W3): no search and every priority again; the sort stays. From an empty list,
   * focus goes to its first card; from the summary line, which leaves with it, to the field.
   */
  const showAll = (focus: "list" | "field") => {
    search.setQuery("");
    setFilter("all");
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
    severalPages && pageScope === "page"
      ? ` on page ${pages.number}`
      : severalBreakpoints && breakpointScope === "breakpoint"
        ? ` on ${BREAKPOINT_LABEL[breakpoint]}`
        : null;
  /**
   * The live region's line: "{n} comments match" while a search is on (U9), else "{n} comments
   * shown" while the priority filter is on.
   */
  const listedAnnouncement = matches
    ? searchStatus(listed.length, listedWhere)
    : priorityFilter !== "all"
      ? `${listedSummary} shown${listedWhere ?? ""}`
      : listedWhere
        ? `${listedSummary}${listedWhere}`
        : "";
  const spokenListed = useSettledAnnouncement(listedAnnouncement);
  /** Search or the priority filter narrows the list: the summary line says how far (U11). */
  const narrowed = matches !== null || priorityFilter !== "all";
  // While a search is on, an empty tab says why and offers the way back (U10). Without one, it
  // says the filter hid its comments only when it did: else the usual empty state.
  const filteredOut: NarrowedEmpty | null = matches
    ? searchEmptyState(
        searchEmpty(tab, countComments(searched), listedCounts, priorityFilter !== "all"),
        tab,
        search.applied,
      )
    : priorityFilter !== "all" &&
        scoped.some(
          (comment) => comment.status === tab && !showsPriority(comment.priority, priorityFilter),
        )
      ? {
          kind: "priority",
          title: filteredOutTitle(priorityFilter),
          body: FILTERED_OUT_BODY,
          actions: [SHOW_ALL_ACTION],
        }
      : null;

  return { showAll, onEmptyAction, spokenListed, narrowed, filteredOut };
}
