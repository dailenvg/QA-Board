"use client";

import { Menu, type MenuItem } from "../ui/Menu";
import { PEOPLE_FILTERS, PEOPLE_LABEL } from "./people-view";
import {
  FILTER_LABEL,
  isDefaultView,
  SORT_LABEL,
  type CommentSort,
  type CommentView,
  type PriorityFilter,
} from "./priority-view";
import { REACTION_FILTER_LABEL, REACTION_FILTERS } from "./reaction-view";

const SORTS: readonly CommentSort[] = ["pin", "priority", "loved"];
const FILTERS: readonly PriorityFilter[] = ["all", "must", "should", "nit", "none"];

interface CommentViewMenuProps {
  view: CommentView;
  onChange: (view: CommentView) => void;
  /** A search narrows the list too: the dot says so, as for a changed view. */
  searching: boolean;
  /** The team's viewer, with people to filter by: offers the People group (U21). */
  people: boolean;
}

function viewItems({
  view,
  onChange,
  people,
}: Omit<CommentViewMenuProps, "searching">): MenuItem[] {
  return [
    ...SORTS.map((sort) => ({
      label: SORT_LABEL[sort],
      group: "Sort by",
      checked: view.sort === sort,
      onSelect: () => onChange({ ...view, sort }),
      testId: `comment-sort-${sort}`,
    })),
    ...(people ? PEOPLE_FILTERS : []).map((choice) => ({
      label: PEOPLE_LABEL[choice],
      group: "People",
      checked: view.people === choice,
      onSelect: () => onChange({ ...view, people: choice }),
      testId: `comment-people-${choice}`,
    })),
    ...FILTERS.map((filter) => ({
      label: FILTER_LABEL[filter],
      group: "Priority",
      checked: view.filter === filter,
      onSelect: () => onChange({ ...view, filter }),
      testId: `comment-filter-${filter}`,
    })),
    ...REACTION_FILTERS.map((reaction) => ({
      label: REACTION_FILTER_LABEL[reaction],
      group: "Reactions",
      checked: view.reaction === reaction,
      onSelect: () => onChange({ ...view, reaction }),
      testId: `comment-reaction-${reaction}`,
    })),
  ];
}

/**
 * The comments panel's "Sort and filter" button (U5, U21): one menu to sort by pin number,
 * priority or most loved, to show everyone's comments or those assigned to or mentioning the
 * viewer (team view only), to show every priority or one, and every comment or those that need
 * thought. A dot marks it while any is changed or a search is on
 * (the sheet may be collapsed over the field); the viewer says how many comments show.
 */
export function CommentViewMenu({ searching, ...props }: CommentViewMenuProps) {
  return (
    <Menu
      label="Sort and filter"
      icon="arrowUpDown"
      indicator={searching || !isDefaultView(props.view)}
      items={viewItems(props)}
      testId="comment-view"
    />
  );
}
