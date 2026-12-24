import { commentLiveSchema, type CommentLive } from "../live/comment-live";
import { isPriority } from "../store/priority";
import type { CommentPriority } from "../store/types";

/** An unsent comment, kept per shared link for this browser tab. */
export interface StoredDraft {
  x: number;
  y: number;
  body: string;
  surfaceKey: string;
  snapshotId: string | null;
  /** Missing on drafts kept before pages. */
  pageId?: string | null;
  commentId: string;
  author?: string;
  /** Missing for none, and on drafts kept before priorities. */
  priority?: CommentPriority;
  /**
   * Where on the live site it was placed, read back as the API reads a comment's. Missing for
   * a draft on a snapshot or page, on drafts kept before live drafts were, and when what was
   * kept isn't one the API would take: such a live draft is kept to copy, never posted pinless.
   */
  live?: CommentLive;
}

export interface DraftStorage {
  load: () => StoredDraft | null;
  save: (draft: StoredDraft | null) => void;
  /** What a restored draft says about itself; the viewer's own reload notice without one. */
  restoredNotice?: string;
}

/** The draft kept, its `live` only when the API would take it; null for no draft. */
function storedDraft(value: unknown): StoredDraft | null {
  if (!isDraft(value)) return null;
  const { live, ...draft } = value as StoredDraft & { live?: unknown };
  if (live === undefined) return draft;
  const parsed = commentLiveSchema.safeParse(live);
  return parsed.success ? { ...draft, live: parsed.data } : draft;
}

function isDraft(value: unknown): value is Omit<StoredDraft, "live"> {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.x === "number" &&
    typeof draft.y === "number" &&
    typeof draft.body === "string" &&
    typeof draft.surfaceKey === "string" &&
    (draft.snapshotId === null || typeof draft.snapshotId === "string") &&
    (draft.pageId === undefined || draft.pageId === null || typeof draft.pageId === "string") &&
    typeof draft.commentId === "string" &&
    (draft.author === undefined || typeof draft.author === "string") &&
    (draft.priority === undefined || isPriority(draft.priority))
  );
}

/**
 * sessionStorage for a share's unsent draft: it survives a reload or a
 * crash in this tab, and is gone when the tab closes for good. It's also kept
 * in memory, so the viewer finds it again after the password screen took its
 * place, even where sessionStorage is refused. The crop is not kept; it's
 * taken again when the comment is sent.
 */
export function createDraftStorage(token: string): DraftStorage {
  const key = `squint:draft:${token}`;
  let kept: StoredDraft | null = null;
  return {
    load() {
      try {
        const stored = sessionStorage.getItem(key);
        if (stored === null) return kept;
        const value: unknown = JSON.parse(stored);
        return storedDraft(value);
      } catch {
        return kept;
      }
    },
    save(draft) {
      kept = draft;
      try {
        if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
        else sessionStorage.removeItem(key);
      } catch {
        // Kept in memory only.
      }
    },
  };
}
