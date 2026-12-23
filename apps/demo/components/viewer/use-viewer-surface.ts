import { useCallback, useMemo, useState } from "react";
import { useViewerBackend } from "@/lib/viewer-backend/backend";
import { useCapture } from "@/lib/capture/use-capture";
import { useIsClient } from "@/lib/use-is-client";
import {
  BREAKPOINT_WIDTH,
  breakpointOf,
  breakpointOfComment,
  type Breakpoint,
} from "@/lib/store/breakpoints";
import { snapshotsFor } from "@/lib/store/snapshots";
import type { Comment, Project, Snapshot, SquintData } from "@/lib/store/types";
import { shownCaptureState } from "./shown-capture-state";
import {
  stageSurface,
  surfaceTargetOf,
  type LiveState,
  type StageSource,
  type SurfacePick,
  type SurfaceTarget,
} from "./surface";
import type { ViewerMode } from "./types";
import type { ViewerPage } from "./use-viewer-page";

/**
 * A phone, under 640 px: with live websites on, the live site opens at the
 * Mobile breakpoint there, since it renders at the breakpoint's real width (S13).
 */
function phoneScreen(): boolean {
  return window.matchMedia("(max-width: 639px)").matches;
}

/** What a card's comment can ask of the live site (`useViewerLive`). */
export interface LiveSurfaceControls {
  /** Shows the live site or the snapshot for now, not remembered (W36). */
  showForNow: (pick: SurfacePick) => void;
  /** Takes the live site to a comment's page. */
  showRoute: (route: string) => void;
}

/**
 * Mode, breakpoint, the snapshot being viewed, and snapshot capture for one
 * project. Websites are reviewed per breakpoint: each has its own latest
 * snapshot, captured at that breakpoint's width. Leaving Comment mode on a
 * website returns to the latest snapshot next time. Page projects show the
 * page `pages` says, which a comment's card can change. With live websites
 * on (`live`), Browse shows the live site while it can (`stageSurface`), and a
 * card from the other surface shows that one for now (`liveControls`).
 */
export function useViewerSurface(
  project: Project,
  data: SquintData,
  pages: ViewerPage,
  /**
   * Where to start, such as a restored draft's snapshot (and so its breakpoint). A null mode
   * isn't known yet (`openingMode`): the stage stays as Browse while it waits, `modeDecided`
   * false, and the first known one is taken unless a mode was chosen meanwhile.
   */
  initial: { mode: ViewerMode | null; snapshotId: string | null },
  /** The website's live session, with live websites on for its workspace; null otherwise. */
  live: LiveState | null = null,
  liveControls: LiveSurfaceControls | null = null,
) {
  const kind = project.source.kind;
  const [decided, setDecided] = useState<ViewerMode | null>(initial.mode);
  if (decided === null && initial.mode !== null) setDecided(initial.mode);
  const mode = decided ?? "browse";
  const [viewedId, setViewedId] = useState<string | null>(initial.snapshotId);
  // Showing another page puts that page on the stage, not an earlier snapshot.
  const [stagedPageId, setStagedPageId] = useState(pages.page?.id);
  if (stagedPageId !== pages.page?.id) {
    setStagedPageId(pages.page?.id);
    setViewedId(null);
  }
  // The screen is measured after hydration, so the server's render and the first client one
  // agree; the live stage is still its skeleton then, so no page shows at the wrong width.
  const hydrated = useIsClient();
  const openingBreakpoint = (): Breakpoint => {
    const start = data.snapshots.find((snapshot) => snapshot.id === initial.snapshotId);
    if (start) return breakpointOf(start.width);
    return live && hydrated && phoneScreen() ? "mobile" : "desktop";
  };
  const [breakpoint, setBreakpointState] = useState<Breakpoint>(openingBreakpoint);
  const [measured, setMeasured] = useState(hydrated);
  if (!measured && hydrated) {
    setMeasured(true);
    setBreakpointState(openingBreakpoint());
  }
  /** The breakpoint the last capture was for, so its failure only shows there. */
  const [capturedFor, setCapturedFor] = useState<Breakpoint>(breakpoint);
  const list = useMemo(() => snapshotsFor(data, project.id), [data, project.id]);
  const snapshots = useMemo(() => new Map(list.map((entry) => [entry.id, entry])), [list]);
  const latestOf = useCallback(
    (at: Breakpoint): Snapshot | null =>
      kind === "url"
        ? (list.findLast((entry) => breakpointOf(entry.width) === at) ?? null)
        : (list.at(-1) ?? null),
    [kind, list],
  );
  const latest = latestOf(breakpoint);
  const viewed = (viewedId && snapshots.get(viewedId)) || null;
  const stage: StageSource = pages.page ? { kind: "pages", page: pages.page } : { kind: "url" };
  const surface = stageSurface(stage, mode, viewed, latest, live);
  const backend = useViewerBackend();
  const url = kind === "url" ? project.source.url : null;
  const capturer = useMemo(
    () =>
      url
        ? (width: number, signal: AbortSignal) =>
            backend.captureSnapshot(project.id, url, width, signal)
        : null,
    [backend, project.id, url],
  );
  const { state: lastCapture, capture } = useCapture(capturer, () => setViewedId(null));
  const captureState = shownCaptureState(lastCapture, {
    capturedFor,
    breakpoint,
    latestId: latest?.id ?? null,
  });

  const setMode = useCallback(
    (next: ViewerMode) => {
      setDecided(next);
      if (next === "browse" && kind === "url") setViewedId(null);
    },
    [kind],
  );

  const setBreakpoint = (next: Breakpoint) => {
    setBreakpointState(next);
    setViewedId(null);
  };

  const captureLatest = useCallback(() => {
    setCapturedFor(breakpoint);
    capture(BREAKPOINT_WIDTH[breakpoint]);
  }, [capture, breakpoint]);

  /**
   * With live websites on, the live site and the snapshot are picked apart from the mode (D19):
   * a live comment shows its page on the live site, and a latest-snapshot comment picked while
   * the live site is on the stage shows the snapshot, both for now, the mode kept for the latter.
   */
  const liveTarget = (target: SurfaceTarget): SurfaceTarget => {
    if (!live || !liveControls) return target;
    if (target.route) {
      liveControls.showForNow("live");
      liveControls.showRoute(target.route);
      return target;
    }
    if (surface.kind !== "live" || target.viewedSnapshotId) return target;
    liveControls.showForNow("snapshot");
    return { ...target, mode: null };
  };

  const showSurfaceOf = (comment: Comment) => {
    const at = kind === "url" ? breakpointOfComment(comment, snapshots) : breakpoint;
    const found = surfaceTargetOf(comment, kind, snapshots, latestOf(at)?.id ?? null);
    if (!found) return;
    const target = liveTarget(found);
    if (target.mode) setDecided(target.mode);
    if (target.pageId) pages.selectPage(target.pageId);
    setBreakpointState(at);
    setViewedId(target.viewedSnapshotId);
  };

  return {
    mode,
    modeDecided: decided !== null,
    setMode,
    breakpoint,
    setBreakpoint,
    surface,
    snapshots,
    latest,
    latestOf,
    capture: { state: captureState, capture: captureLatest },
    showSurfaceOf,
    showLatest: () => setViewedId(null),
  };
}
