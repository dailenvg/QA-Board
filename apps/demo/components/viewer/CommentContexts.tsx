import type { ReactNode } from "react";
import { CommentMatchesContext } from "./comment-matches";
import type { CommentMatches } from "./comment-search";
import { CommentThreadsContext, type CommentThreads } from "./comment-threads";

interface CommentContextsProps {
  threads: CommentThreads;
  /** What the search found; null without a search. */
  matches: CommentMatches | null;
  children: ReactNode;
}

/**
 * What cards and the pin's popover read: the viewer's threads and the search's matches,
 * together, so the list and the popover are given the same pair.
 */
export function CommentContexts({ threads, matches, children }: CommentContextsProps) {
  return (
    <CommentThreadsContext value={threads}>
      <CommentMatchesContext value={matches}>{children}</CommentMatchesContext>
    </CommentThreadsContext>
  );
}
