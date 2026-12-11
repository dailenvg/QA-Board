import type { Comment } from "@/lib/store/types";
import { SHOW_ALL_ACTION, type NarrowedEmpty } from "./comment-search-copy";
import {
  FILTERS_HIDE_ALL,
  FILTERS_HIDE_ALL_BODY,
  PEOPLE_FILTERED_OUT,
  type PeopleFilter,
} from "./people-view";
import { FILTERED_OUT_BODY, filteredOutTitle, type CommentView } from "./priority-view";
import { REACTION_FILTERED_OUT, type ReactionFilter } from "./reaction-view";
import type { CommentTab } from "./types";

/** Whether the tab had comments the filters hid: `before` holds more of them than `after`. */
function hid(tab: CommentTab, before: readonly Comment[], after: readonly Comment[]): boolean {
  const count = (list: readonly Comment[]) =>
    list.filter((comment) => comment.status === tab).length;
  return count(before) > count(after);
}

/**
 * Why a tab with no search is empty, when the filters hid its comments (U22, §8.2): the People
 * filter's title, the priority filter's, the Reactions filter's, or one for two or more together;
 * null when nothing was hidden, for the usual empty state.
 */
export function filteredOutState(
  tab: CommentTab,
  scoped: readonly Comment[],
  listed: readonly Comment[],
  priorityFilter: CommentView["filter"],
  peopleFilter: PeopleFilter,
  reactionFilter: ReactionFilter,
): NarrowedEmpty | null {
  if (!hid(tab, scoped, listed)) return null;
  const actions = [SHOW_ALL_ACTION];
  const on = [peopleFilter !== "everyone", priorityFilter !== "all", reactionFilter !== "any"];
  if (on.filter(Boolean).length > 1) {
    return { kind: "filters", title: FILTERS_HIDE_ALL, body: FILTERS_HIDE_ALL_BODY, actions };
  }
  if (reactionFilter !== "any") {
    return { kind: "reaction", title: REACTION_FILTERED_OUT, body: FILTERED_OUT_BODY, actions };
  }
  if (peopleFilter !== "everyone") {
    return {
      kind: `people-${peopleFilter}`,
      title: PEOPLE_FILTERED_OUT[peopleFilter],
      body: FILTERED_OUT_BODY,
      actions,
    };
  }
  return priorityFilter === "all"
    ? null
    : {
        kind: "priority",
        title: filteredOutTitle(priorityFilter),
        body: FILTERED_OUT_BODY,
        actions,
      };
}
