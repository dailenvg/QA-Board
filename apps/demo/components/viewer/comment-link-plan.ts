import { sameRoute } from "@/lib/live/comment-live";
import type { Comment } from "@/lib/store/types";
import { showsPriority, type PriorityFilter } from "./priority-view";
import { showsReaction, type ReactionFilter } from "./reaction-view";
import { commentSurfaceKey } from "./surface";
import type { CommentTab } from "./types";

/** The viewer's state as a comment link is followed: everything that could hide the comment. */
export interface LinkedView {
  tab: CommentTab;
  filter: PriorityFilter;
  reaction: ReactionFilter;
  /**
   * A restored draft's surface (`Draft.surfaceKey`), or null. The stage stays there, so the
   * unsent comment isn't left out of sight.
   */
  draftSurfaceKey: string | null;
  /** The comments the list's page or breakpoint scope shows now. */
  scoped: readonly Pick<Comment, "id">[];
  /** The comments the panel's search finds, or null while there's no search. */
  searched: readonly Pick<Comment, "id">[] | null;
  /** The comments the People filter shows ("Mentions me"), or null while it shows everyone's. */
  peopleShown: readonly Pick<Comment, "id">[] | null;
}

/** What to change so a linked comment shows: only what hides it (D16). */
export interface CommentLinkWidening {
  id: string;
  /** The tab it's listed on, when it's the other one; else null. */
  tab: CommentTab | null;
  /** The priority filter hides it: show every priority. */
  showAllPriorities: boolean;
  /** The Reactions filter hides it: show every comment. */
  showAllReactions: boolean;
  /** The panel's search hides it: clear the search, so the link never opens into an empty list. */
  clearSearch: boolean;
  /** The People filter hides it: show everyone's comments. */
  showEveryone: boolean;
  /** The stage stays put and the list's page or breakpoint scope hides it: show them all. */
  showAllScope: boolean;
  /**
   * A restored draft holds the stage on another surface: select the card only, without
   * bringing the pin's surface (and its popover) onto the stage.
   */
  keepStage: boolean;
}

export type CommentLinkPlan = ({ found: true } & CommentLinkWidening) | { found: false };

/**
 * How to show the comment a link names, among the `comments` this viewer can
 * see (a guest's are the review link's), or not found. Brings it onto the stage
 * (its page, snapshot or breakpoint) unless a restored draft is there, and
 * widens only the tab, priority filter, Reactions filter, People filter, search or scope that would hide it.
 */
export function planCommentLink(
  id: string,
  comments: readonly Comment[],
  view: LinkedView,
): CommentLinkPlan {
  const comment = comments.find((entry) => entry.id === id);
  if (!comment) return { found: false };
  const keepStage =
    view.draftSurfaceKey !== null && commentSurfaceKey(comment) !== view.draftSurfaceKey;
  return {
    found: true,
    id,
    tab: comment.status === view.tab ? null : comment.status,
    showAllPriorities: !showsPriority(comment.priority, view.filter),
    showAllReactions: !showsReaction(comment, view.reaction),
    clearSearch: view.searched !== null && !view.searched.some((entry) => entry.id === id),
    showEveryone: view.peopleShown !== null && !view.peopleShown.some((entry) => entry.id === id),
    showAllScope: keepStage && !view.scoped.some((entry) => entry.id === id),
    keepStage,
  };
}

/** How long a link to a live comment waits for its pin to attach before the card takes over (S12). */
export const LIVE_LINK_WAIT_MS = 8_000;

/**
 * Where the live site landed the last time a card took it to a page: the page `asked` for, and
 * the page it `landed` on, as it reported it. They differ when the site redirected.
 */
export interface LiveLanding {
  asked: string;
  landed: string;
}

/**
 * The live site as a comment link finds it: whether it can show now, whether a comment's pin is
 * drawn on its element (attached, or covered) and in view, where its popover can open, and
 * where the site landed (`LiveLanding`), null until it has after a card asked.
 */
export interface LinkedLive {
  available: boolean;
  pinShown: (id: string) => boolean;
  landing: LiveLanding | null;
}

/**
 * How a link opens a comment placed on the live site (S12): `wait` for its pin while the live
 * site goes to its page (selecting the card takes it there, with no navigation when it's
 * already on that page); `card`, its card and chip at once, with the live site unavailable.
 * Null for a comment on any other surface.
 */
export function liveLinkStart(
  comment: Pick<Comment, "live">,
  live: Pick<LinkedLive, "available"> | null,
): "wait" | "card" | null {
  if (!comment.live) return null;
  return live?.available ? "wait" : "card";
}

/**
 * Whether the live site, taken to `route`, landed on another page: a redirect, where the
 * comment's pin isn't listed, so it can't attach. Never remapped (S12).
 */
export function redirectedFrom(route: string, landing: LiveLanding | null): boolean {
  return landing !== null && sameRoute(landing.asked, route) && !sameRoute(landing.landed, route);
}

interface LiveLinkProgress {
  /** The pin is shown (`LinkedLive.pinShown`). */
  shown: boolean;
  /** Ms since the wait began. */
  elapsed: number;
  available: boolean;
  /** The site landed elsewhere than the comment's page (`redirectedFrom`). */
  redirected: boolean;
}

/**
 * Where a link's wait for a live pin stands: `open` once the pin is shown; `give-up`, when its
 * card and chip take over (W9, W10), once the site stops being available or has redirected away
 * from the comment's page, or after `LIVE_LINK_WAIT_MS` without the pin; `wait` until then. A
 * site already on the comment's page, or still on its way there, waits.
 */
export function liveLinkStep({
  shown,
  elapsed,
  available,
  redirected,
}: LiveLinkProgress): "open" | "wait" | "give-up" {
  if (shown) return "open";
  return available && !redirected && elapsed < LIVE_LINK_WAIT_MS ? "wait" : "give-up";
}
