import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Breakpoint } from "@/lib/store/breakpoints";
import { useIsClient } from "@/lib/use-is-client";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import { isLiveKey } from "./live-pins";
import type { Draft } from "./types";
import type { useViewerLive } from "./use-viewer-live";

interface RestoredLiveDraftOptions {
  draft: Draft | null;
  setDraft: Dispatch<SetStateAction<Draft | null>>;
  /** Live websites apply to this session (`useViewerStage`'s `liveApplies`). */
  liveApplies: boolean;
  live: Pick<ReturnType<typeof useViewerLive>, "showForNow" | "showRoute">;
  setBreakpoint: (breakpoint: Breakpoint) => void;
  owner: boolean;
}

/**
 * A live draft is only ever posted with its place on the site. When one is restored after a
 * reload (review links keep drafts), the live site goes back to its page and breakpoint for now,
 * and its pin is drawn on its element again. With no live site to go to, no place kept, or the
 * live site gone mid-session, it's kept to copy instead (W54): floating with Copy text and the
 * note for the viewer's role (the member's or the guest's), never posted without a pin.
 */
export function useRestoredLiveDraft({
  draft,
  setDraft,
  liveApplies,
  live,
  setBreakpoint,
  owner,
}: RestoredLiveDraftOptions) {
  const restored = useRef(draft);
  // After hydration, once the remembered surface pick is read, so "for now" is measured from it.
  const hydrated = useIsClient();
  useEffect(() => {
    if (!hydrated) return;
    const first = restored.current;
    restored.current = null;
    if (!first?.live || first.liveOff || !liveApplies) return;
    setBreakpoint(first.live.breakpoint);
    live.showForNow("live");
    live.showRoute(first.live.route);
  }, [hydrated, live, liveApplies, setBreakpoint]);

  const stranded =
    draft !== null &&
    isLiveKey(draft.surfaceKey) &&
    !draft.liveOff &&
    !draft.sending &&
    (!draft.live || !liveApplies);
  const strandedId = stranded ? draft.commentId : null;
  useEffect(() => {
    if (!strandedId) return;
    const error = owner ? LIVE_COMMENT_COPY.keptNote : LIVE_COMMENT_COPY.keptNoteGuest;
    setDraft((current) =>
      current?.commentId === strandedId ? { ...current, liveOff: true, error } : current,
    );
  }, [owner, setDraft, strandedId]);
}
