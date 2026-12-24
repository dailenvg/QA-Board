import { useEffect, useState } from "react";
import type { DraftStorage } from "@/lib/share-client/draft-storage";
import { isLiveKey } from "./live-pins";
import type { Draft } from "./types";

const RESTORED = "This comment wasn't sent before the page closed. Retry to post it, or cancel it.";

/**
 * A draft kept from before a reload, shown as unsent until it's posted. Its place on the live
 * site comes back only on a live page's surface, so a snapshot's or a page's draft can never
 * post as live too.
 */
export function restoreDraft(storage: DraftStorage | undefined): Draft | null {
  const stored = storage?.load();
  if (!stored) return null;
  const { live, ...draft } = stored;
  return {
    ...draft,
    pageId: draft.pageId ?? null,
    ...(live && isLiveKey(draft.surfaceKey) ? { live } : {}),
    sending: false,
    error: storage?.restoredNotice ?? RESTORED,
    crop: null,
  };
}

/**
 * The comment being written. With `storage` (shared links), a draft with
 * text is kept across reloads, comes back marked unsent, and leaving the page
 * asks first. A live draft keeps where on the site it was placed
 * (`useRestoredLiveDraft` takes it back there).
 */
export function useViewerDraft(storage: DraftStorage | undefined) {
  const [draft, setDraft] = useState<Draft | null>(() => restoreDraft(storage));
  const unsent = Boolean(storage && draft?.body.trim());

  // Keep the draft with text across a reload; drop it once posted or cancelled.
  useEffect(() => {
    if (!storage) return;
    if (!draft?.body.trim()) {
      storage.save(null);
      return;
    }
    const { x, y, body, surfaceKey, snapshotId, pageId, commentId, author, priority, live } = draft;
    storage.save({
      x,
      y,
      body,
      surfaceKey,
      snapshotId,
      pageId,
      commentId,
      ...(author ? { author } : {}),
      ...(priority ? { priority } : {}),
      ...(live ? { live } : {}),
    });
  }, [draft, storage]);

  // Leaving with an unsent comment asks first.
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);

  return [draft, setDraft] as const;
}
