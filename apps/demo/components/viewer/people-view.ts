import type { Comment, Reply } from "@/lib/store/types";

/**
 * Sort and filter's People group (D30, U21): every comment, or those that mention the viewer.
 * Team view only. "Assigned to me" joins it with assignees.
 */
export type PeopleFilter = "everyone" | "mentions";

export const PEOPLE_LABEL: Record<PeopleFilter, string> = {
  everyone: "Everyone",
  mentions: "Mentions me",
};

/** Whether the comment's words, or any of its replies', mention the member whose key is `you`. */
export function mentionsMe(
  comment: Pick<Comment, "mentions">,
  replies: readonly Pick<Reply, "mentions">[],
  you: string,
): boolean {
  return (
    comment.mentions?.includes(you) === true ||
    replies.some((reply) => reply.mentions?.includes(you) === true)
  );
}

/**
 * Which comments `filter` shows to the member whose key is `you`, or null when it shows them all
 * (Everyone, or no `you` to match: outside the team's viewer).
 */
export function peopleShows(
  filter: PeopleFilter,
  you: string | null,
  repliesOf: (commentId: string) => readonly Pick<Reply, "mentions">[] | undefined,
): ((comment: Pick<Comment, "id" | "mentions">) => boolean) | null {
  if (filter === "everyone" || you === null) return null;
  return (comment) => mentionsMe(comment, repliesOf(comment.id) ?? [], you);
}

/** The empty list's title when the People filter alone hides every comment on the tab (U22). */
export const PEOPLE_FILTERED_OUT: Record<Exclude<PeopleFilter, "everyone">, string> = {
  mentions: "No mentions of you here",
};

/** The empty list's title when the People and priority filters together hide every comment. */
export const FILTERS_HIDE_ALL = "No comments match these filters";
/** Its line under the title. */
export const FILTERS_HIDE_ALL_BODY = "Change the filters to see the rest.";
