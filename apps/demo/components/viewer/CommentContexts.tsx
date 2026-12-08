import type { ReactNode } from "react";
import { CommentMatchesContext } from "./comment-matches";
import type { CommentMatches } from "./comment-search";
import { CommentThreadsContext, type CommentThreads } from "./comment-threads";
import { ReactionContext, type ReactionActionsValue } from "./reaction-context";

interface CommentContextsProps {
  threads: CommentThreads;
  /** What the search found; null without a search. */
  matches: CommentMatches | null;
  /** What the reaction bars read and toggle through. */
  reactions: ReactionActionsValue;
  children: ReactNode;
}

/**
 * What cards and the pin's popover read: the viewer's threads, the search's matches and the
 * reaction bars' toggles, together, so the list and the popover are given the same.
 */
export function CommentContexts({ threads, matches, reactions, children }: CommentContextsProps) {
  return (
    <CommentThreadsContext value={threads}>
      <CommentMatchesContext value={matches}>
        <ReactionContext value={reactions}>{children}</ReactionContext>
      </CommentMatchesContext>
    </CommentThreadsContext>
  );
}
