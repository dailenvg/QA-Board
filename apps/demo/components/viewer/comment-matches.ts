import { createContext, use } from "react";
import type { Reply } from "@/lib/store/types";
import type { CommentMatch, CommentMatches, ReplyMatch } from "./comment-search";

/**
 * The panel's search results (`searchComments`), which cards, the pin's popover and replies
 * read to mark what matched (U7); null while there's no search.
 */
export const CommentMatchesContext = createContext<CommentMatches | null>(null);

/** Where the search matched this comment, or null (no search, or no match). */
export function useCommentMatch(commentId: string): CommentMatch | null {
  return use(CommentMatchesContext)?.get(commentId) ?? null;
}

/** Where the search matched this reply, or null. */
export function useReplyMatch(reply: Pick<Reply, "id" | "commentId">): ReplyMatch | null {
  const match = useCommentMatch(reply.commentId);
  return match?.replies.find((entry) => entry.replyId === reply.id) ?? null;
}
