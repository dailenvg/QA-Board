import type { Result } from "@/lib/store/store";
import type { MentionPick } from "./mention-picks";

/**
 * Words typed in reply boxes and not sent yet, by comment id, with the people picked to mention
 * in them, kept in memory only.
 */
export interface ReplyDrafts {
  /** The comment's unsent reply; empty without one. */
  draftOf: (commentId: string) => string;
  /** Keeps the words as typed; empty ones (cleared, or sent) drop the draft and its picks. */
  keepDraft: (commentId: string, body: string) => void;
  /** The people picked from the mention picker in the comment's unsent reply; none without. */
  picksOf: (commentId: string) => readonly MentionPick[];
  /** Keeps the picks as they're made, so a box mounted again still mentions them. */
  keepPicks: (commentId: string, picks: readonly MentionPick[]) => void;
}

const NO_PICKS: readonly MentionPick[] = [];

/**
 * A comment's reply box lives in its card or in its pin's popover, whichever
 * shows the thread, and a box that unmounts takes its state with it. The
 * draft outlives both, so words typed in the card are still there in the
 * popover, and back, and so are the people picked to mention in them (their
 * "@Name" alone would send as plain words). Never stored: a reload starts empty.
 */
export function createReplyDrafts(): ReplyDrafts {
  const drafts = new Map<string, string>();
  const picks = new Map<string, readonly MentionPick[]>();
  return {
    draftOf: (commentId) => drafts.get(commentId) ?? "",
    keepDraft: (commentId, body) => {
      if (body) drafts.set(commentId, body);
      else {
        drafts.delete(commentId);
        picks.delete(commentId);
      }
    },
    picksOf: (commentId) => picks.get(commentId) ?? NO_PICKS,
    keepPicks: (commentId, chosen) => {
      if (chosen.length) picks.set(commentId, chosen);
      else picks.delete(commentId);
    },
  };
}

/**
 * Sends a comment's reply through `post`, its words (and picks) leaving the
 * draft as the send starts: a box that mounts meanwhile (the thread moved
 * between the card and the popover) starts empty, so it can't post the same
 * words again under a new id. A refusal puts them back, unless something new
 * was typed since.
 */
export async function sendReplyDraft<T>(
  drafts: ReplyDrafts,
  commentId: string,
  body: string,
  post: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const picks = drafts.picksOf(commentId);
  drafts.keepDraft(commentId, "");
  const result = await post();
  if (!result.ok && !drafts.draftOf(commentId)) {
    drafts.keepDraft(commentId, body);
    drafts.keepPicks(commentId, picks);
  }
  return result;
}
