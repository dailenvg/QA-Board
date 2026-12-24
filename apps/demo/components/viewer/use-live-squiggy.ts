import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { useEffect, useMemo } from "react";
import { sameRoute } from "@/lib/live/comment-live";
import type { Breakpoint } from "@/lib/store/breakpoints";
import type { Comment } from "@/lib/store/types";
import { liveFallbackSignal, livePinsLostSignal } from "@/lib/squiggy/live-signals";

interface LiveSquiggyOptions {
  projectId: string;
  /**
   * Whose pages the lost-pins mood is told once for: the project, or a guest's link (every
   * link's project has the same id, and a folder link opens several in one tab).
   */
  session: string;
  /** A fallback the person can see, by reason (`liveFallbackReason`); null for none. */
  fallback: string | null;
  /** The live site's page while it's on the stage; null otherwise. */
  route: string | null;
  /** The breakpoint on the stage, whose pins the site tracks. */
  breakpoint: Breakpoint;
  comments: readonly Comment[];
  /** Where the tracked pins stand (`useLiveTracking`'s `anchors`). */
  anchors: ReadonlyMap<string, AnchorState>;
}

/**
 * The ids of the project's comments placed on `route` at `breakpoint`: the pins the site tracks
 * there. The draft's isn't one, and nor is any from the page before, whose reports stay until
 * the site answers for the new one (a page change inside the site, say).
 */
export function livePinIds(
  comments: readonly Comment[],
  projectId: string,
  route: string,
  breakpoint: Breakpoint,
): ReadonlySet<string> {
  return new Set(
    comments
      .filter(
        ({ projectId: project, live }) =>
          project === projectId &&
          live !== undefined &&
          live.breakpoint === breakpoint &&
          sameRoute(live.route, route),
      )
      .map(({ id }) => id),
  );
}

/**
 * Squiggy and the live site (D28): thinking at a fallback the person can see, once per visit per
 * reason; searching when a comment's pin on the page on the stage has lost its element, once
 * per page. Moods only, no speech (W29).
 */
export function useLiveSquiggy({
  projectId,
  session,
  fallback,
  route,
  breakpoint,
  comments,
  anchors,
}: LiveSquiggyOptions) {
  useEffect(() => {
    if (fallback) liveFallbackSignal(fallback);
  }, [fallback]);

  const pinIds = useMemo(
    () => (route === null ? null : livePinIds(comments, projectId, route, breakpoint)),
    [comments, projectId, route, breakpoint],
  );
  const lost =
    pinIds !== null && [...anchors].some(([id, state]) => state === "missing" && pinIds.has(id));
  useEffect(() => {
    if (lost && route !== null) livePinsLostSignal(session, route);
  }, [lost, session, route]);
}
