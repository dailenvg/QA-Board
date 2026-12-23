import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { useMemo } from "react";
import { sameRoute } from "@/lib/live/comment-live";
import {
  activeByBreakpoint,
  breakpointOfComment,
  commentsAtBreakpoint,
  spansBreakpoints,
  type Breakpoint,
} from "@/lib/store/breakpoints";
import { pagesOf } from "@/lib/store/pages";
import { pageCounts } from "@/lib/store/selectors";
import { countComments } from "@/lib/store/status";
import type { Comment, Project, Reply, Snapshot, SquintData } from "@/lib/store/types";
import type { BreakpointScope } from "./BreakpointFilter";
import { bySearch, narrowComments, searchComments } from "./comment-search";
import { liveKey } from "./live-pins";
import type { PageFilterScope, PageScope } from "./PageFilter";
import { peopleShows } from "./people-view";
import { sortComments, type CommentView } from "./priority-view";
import { commentSurfaceKey, pinInSurface, placementOf } from "./surface";
import type { CommentTab } from "./types";
import { useMentionPeople } from "./use-mention-people";
import type { ViewerPage } from "./use-viewer-page";

interface CommentScopeOptions {
  data: SquintData;
  project: Project;
  /** The project's comments, in pin order. */
  comments: readonly Comment[];
  /** Each comment's pin number order (`pinOrder`), for sorting by pin. */
  order: ReadonlyMap<string, number>;
  website: boolean;
  pages: ViewerPage;
  snapshots: ReadonlyMap<string, Snapshot>;
  breakpoint: Breakpoint;
  latestOf: (at: Breakpoint) => Snapshot | null;
  breakpointScope: BreakpointScope;
  pageScope: PageScope;
  /** "Sort and filter": for this visit only. */
  commentView: CommentView;
  tab: CommentTab;
  /** The surface on stage now (`surfaceKey`): only its comments are pinned. */
  stageKey: string;
  /** Each comment's replies, for the search to find words in them. */
  repliesByComment: ReadonlyMap<string, readonly Reply[]>;
  /** The search's folded query; empty for no search. */
  needle: string;
  /** Live websites are on for this website project: legacy frame pins are listed only (U34). */
  liveOn: boolean;
  /** The live site's page, while it's on the stage; null otherwise. */
  liveRoute: string | null;
  /** Where the live site's pins stand against their elements, by comment id (D33). */
  anchors: ReadonlyMap<string, AnchorState>;
}

/** Where a website comment sits, for telling the live site's pages apart: its page, or elsewhere. */
const placeOf = (comment: Comment) => (comment.live ? liveKey(comment.live.route) : "elsewhere");

/**
 * Which comments show, and where: the scope the page (an image project's, or the live site's,
 * U4) or breakpoint filter leaves, what the search, the People, priority and Reactions filters then hide, the list in its sort order, the
 * pins on the stage, and the counts that go with them. Derived only: it changes no state, so the
 * search reset (an empty project has nothing to search) stays with the state's owner.
 */
export function useCommentScope({
  data,
  project,
  comments,
  order,
  website,
  pages,
  snapshots,
  breakpoint,
  latestOf,
  breakpointScope,
  pageScope,
  commentView,
  tab,
  stageKey,
  repliesByComment,
  needle,
  liveOn,
  liveRoute,
  anchors,
}: CommentScopeOptions) {
  const { source } = project;
  const priorityFilter = commentView.filter;
  const reactionFilter = commentView.reaction;
  /** The viewer's person key, for "Mentions me"; null outside the team's viewer (no People filter). */
  const you = useMentionPeople()?.find((person) => person.you)?.key ?? null;
  /** The People filter as it narrows the list: Everyone where there's nobody to filter by. */
  const peopleFilter = you === null ? "everyone" : commentView.people;
  const severalPages = pages.total > 1;
  const pageId = pages.page?.id;
  /** A website's comments at the current breakpoint: the only ones it can pin. */
  const onBreakpoint = useMemo(
    () => (website ? commentsAtBreakpoint(comments, snapshots, breakpoint) : comments),
    [website, comments, snapshots, breakpoint],
  );
  // "All breakpoints" is offered once comments sit at two of them, so it stays put as the
  // breakpoint changes (as "All pages" does on page projects).
  const severalBreakpoints = useMemo(
    () => website && spansBreakpoints(comments, snapshots),
    [website, comments, snapshots],
  );
  const allBreakpoints = severalBreakpoints && breakpointScope === "all";
  /** "This page / All pages" for the live site's pages, offered while comments sit on several. */
  const severalRoutes = useMemo(
    () => liveRoute !== null && new Set(comments.map(placeOf)).size > 1,
    [liveRoute, comments],
  );
  const pageFilter: PageFilterScope | null = severalPages
    ? { spoken: `page ${pages.number}`, title: `Page ${pages.number}` }
    : severalRoutes && liveRoute !== null
      ? { spoken: liveRoute, title: liveRoute }
      : null;
  /**
   * On websites the comments at the current breakpoint, or all of them ("All breakpoints");
   * on page projects all of them, or those on the page shown ("This page").
   */
  const scoped = useMemo(() => {
    if (website) {
      const shown = allBreakpoints ? comments : onBreakpoint;
      return severalRoutes && liveRoute !== null && pageScope === "page"
        ? shown.filter((comment) => comment.live && sameRoute(comment.live.route, liveRoute))
        : shown;
    }
    return severalPages && pageScope === "page"
      ? comments.filter((comment) => comment.pageId === pageId)
      : comments;
  }, [
    website,
    allBreakpoints,
    comments,
    onBreakpoint,
    severalRoutes,
    liveRoute,
    severalPages,
    pageScope,
    pageId,
  ]);
  /** What the search finds among every comment and its replies, by id; null without a search. */
  const matches = useMemo(
    () => searchComments(comments, (id) => repliesByComment.get(id), needle),
    [comments, repliesByComment, needle],
  );
  /** `scoped`, less those the search hides: what the People and priority filters narrow further. */
  const searched = useMemo(() => bySearch(scoped, matches), [scoped, matches]);
  /** What the People filter shows ("Mentions me", D30); null for everyone. */
  const shows = useMemo(
    () => peopleShows(peopleFilter, you, (id) => repliesByComment.get(id)),
    [peopleFilter, you, repliesByComment],
  );
  /** `scoped`, less those search and the filters hide: the list, its counts and the pins. */
  const listed = useMemo(
    () => narrowComments(scoped, matches, shows, priorityFilter, reactionFilter),
    [scoped, matches, shows, priorityFilter, reactionFilter],
  );
  /** The list in the order picked: pin number, priority (D11) or most loved (D22). */
  const ordered = useMemo(
    () => sortComments(listed, commentView.sort, order),
    [listed, commentView.sort, order],
  );
  /** Each listed comment's breakpoint, while the list shows them all: cards name it. */
  const listedBreakpoints = useMemo(
    () =>
      allBreakpoints
        ? new Map(comments.map((comment) => [comment.id, breakpointOfComment(comment, snapshots)]))
        : undefined,
    [allBreakpoints, comments, snapshots],
  );
  const perPage = useMemo(() => pageCounts(data, project), [data, project]);
  const pageNumbers = useMemo(
    () =>
      severalPages
        ? new Map(pagesOf(project).map((page, index) => [page.id, index + 1]))
        : undefined,
    [severalPages, project],
  );
  // Not `listed`: with "All breakpoints", Desktop's frame-anchored pins would land on a narrower frame.
  const onStage = (
    website ? narrowComments(onBreakpoint, matches, shows, priorityFilter, reactionFilter) : listed
  ).filter((comment) => commentSurfaceKey(comment) === stageKey);
  // Resolved pins only show on the Resolved tab.
  const pins =
    tab === "active" ? onStage.filter((comment) => comment.status === "active") : onStage;
  const placements = useMemo(
    () =>
      new Map(
        comments.map((comment) => {
          const at = website ? breakpointOfComment(comment, snapshots) : breakpoint;
          const latestId = latestOf(at)?.id ?? null;
          const stage = { liveOn, liveRoute, anchors };
          return [comment.id, placementOf(comment, source.kind, snapshots, latestId, stage)];
        }),
      ),
    [comments, website, source.kind, snapshots, breakpoint, latestOf, liveOn, liveRoute, anchors],
  );
  /** Pins in surface px, so each card's thumbnail can centre on its own. */
  const cropPins = useMemo(() => {
    const projectPages = pagesOf(project);
    return new Map(
      comments.map((comment) => [comment.id, pinInSurface(comment, snapshots, projectPages)]),
    );
  }, [comments, snapshots, project]);
  const counts = countComments(comments);
  const scopedCounts = countComments(scoped);
  const listedCounts = countComments(listed);
  const breakpointCounts = useMemo(
    () => activeByBreakpoint(comments, snapshots),
    [comments, snapshots],
  );

  return {
    severalPages,
    pageFilter,
    severalBreakpoints,
    scoped,
    matches,
    searched,
    peopleFilter,
    reactionFilter,
    peopleFiltering: you !== null,
    shows,
    listed,
    ordered,
    listedBreakpoints,
    perPage,
    pageNumbers,
    pins,
    placements,
    cropPins,
    counts,
    scopedCounts,
    listedCounts,
    breakpointCounts,
  };
}
