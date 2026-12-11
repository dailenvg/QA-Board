import { matchAll, type MatchRange } from "@/lib/store/search";
import type { CommentCounts } from "@/lib/store/status";
import type { Comment, Reply } from "@/lib/store/types";
import { filterByPriority, type PriorityFilter } from "./priority-view";
import { filterByReaction, type ReactionFilter } from "./reaction-view";
import type { CommentTab } from "./types";

/** Where a search matched one reply: every range in its words and in its author's name. */
export interface ReplyMatch {
  replyId: string;
  body: readonly MatchRange[];
  author: readonly MatchRange[];
}

/**
 * Where a search matched one comment (D37): every range in its words and its author's name,
 * and the replies that matched, oldest first. Empty ranges where a field didn't match.
 */
export interface CommentMatch {
  body: readonly MatchRange[];
  author: readonly MatchRange[];
  replies: readonly ReplyMatch[];
}

/** The comments a search found, by id. */
export type CommentMatches = ReadonlyMap<string, CommentMatch>;

type Searchable = Pick<Comment, "body" | "author">;
type SearchableReply = Pick<Reply, "id" | "body" | "author">;

/**
 * Where `needle` (folded, `foldQuery`) appears in the comment's words or author, or any of its
 * replies' words or authors, ignoring case and accents; null when nowhere. A mention is words,
 * so "@Dana" and "Dana" both find it.
 */
export function matchComment(
  comment: Searchable,
  replies: readonly SearchableReply[],
  needle: string,
): CommentMatch | null {
  if (!needle) return null;
  const body = matchAll(comment.body, needle);
  const author = matchAll(comment.author, needle);
  const matched = replies.flatMap((reply) => {
    const replyBody = matchAll(reply.body, needle);
    const replyAuthor = matchAll(reply.author, needle);
    return replyBody.length || replyAuthor.length
      ? [{ replyId: reply.id, body: replyBody, author: replyAuthor }]
      : [];
  });
  if (!body.length && !author.length && !matched.length) return null;
  return { body, author, replies: matched };
}

/** Every comment `needle` finds, by id; null for an empty needle (no search, nothing hidden). */
export function searchComments(
  comments: readonly Comment[],
  repliesOf: (commentId: string) => readonly SearchableReply[] | undefined,
  needle: string,
): CommentMatches | null {
  if (!needle) return null;
  const matches = new Map<string, CommentMatch>();
  for (const comment of comments) {
    const match = matchComment(comment, repliesOf(comment.id) ?? [], needle);
    if (match) matches.set(comment.id, match);
  }
  return matches;
}

/** The comments a search found, in the order given; the same list when there's no search. */
export function bySearch<T extends Pick<Comment, "id">>(
  comments: readonly T[],
  matches: CommentMatches | null,
): readonly T[] {
  return matches ? comments.filter((comment) => matches.has(comment.id)) : comments;
}

/** The comments the People filter shows (`peopleShows`), in the order given; all without one. */
export function byPeople<T>(comments: readonly T[], shows: ((comment: T) => boolean) | null) {
  return shows ? comments.filter(shows) : comments;
}

/**
 * The panel's narrowing after the page or breakpoint scope (A18, D38): search, then People
 * (`shows`, null for everyone), then priority, then reactions. The list, its tab counts and the
 * pins all come from this.
 */
export function narrowComments<T extends Pick<Comment, "id" | "priority" | "reactions">>(
  scoped: readonly T[],
  matches: CommentMatches | null,
  shows: ((comment: T) => boolean) | null,
  filter: PriorityFilter,
  reaction: ReactionFilter,
): readonly T[] {
  return filterByReaction(
    filterByPriority(byPeople(bySearch(scoped, matches), shows), filter),
    reaction,
  );
}

/**
 * How many replies matched under a comment that matched only in its replies (U8), for the
 * collapsed card's "{k} matching"; 0 when its own words or author matched, or nothing did.
 */
export function replyOnlyMatches(match: CommentMatch | null | undefined): number {
  if (!match || match.body.length || match.author.length) return 0;
  return match.replies.length;
}

/** Why a searched tab is empty (U10), so the empty state can offer the way back. */
export type SearchEmpty =
  /** Nothing matches on either tab. */
  | { kind: "none" }
  /** Nothing here, but `count` on the other tab, with the same filters. */
  | { kind: "other"; tab: CommentTab; count: number }
  /** The search finds some, but a filter (People or priority) hides them. */
  | { kind: "filters" };

const OTHER_TAB: Record<CommentTab, CommentTab> = { active: "resolved", resolved: "active" };

/**
 * Why `tab` is empty while a search is on. `searched` counts the scope's comments the search
 * finds; `listed`, those a filter leaves of them; `filtered`, whether a filter is on. A filter
 * hiding this tab's matches comes first, then the other tab's matches, then a filter hiding
 * the other tab's.
 */
export function searchEmpty(
  tab: CommentTab,
  searched: CommentCounts,
  listed: CommentCounts,
  filtered: boolean,
): SearchEmpty {
  const other = OTHER_TAB[tab];
  if (filtered && searched[tab] > 0) return { kind: "filters" };
  if (listed[other] > 0) return { kind: "other", tab: other, count: listed[other] };
  if (filtered && searched[other] > 0) return { kind: "filters" };
  return { kind: "none" };
}
