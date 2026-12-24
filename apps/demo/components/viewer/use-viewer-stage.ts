import { useState } from "react";
import { useFrameCheck } from "@/lib/frame-check/use-frame-check";
import { BREAKPOINT_WIDTH } from "@/lib/store/breakpoints";
import type { Project, SquintData } from "@/lib/store/types";
import { useIsClient } from "@/lib/use-is-client";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import { rememberedMode } from "./mode-memory";
import { openingMode } from "./opening-mode";
import type { Draft, ScreenshotHandler } from "./types";
import { useHidePins } from "./use-hide-pins";
import { useLiveSquiggy } from "./use-live-squiggy";
import { useLiveTracking } from "./use-live-tracking";
import { liveFallbackReason, useViewerLive } from "./use-viewer-live";
import type { ViewerPage } from "./use-viewer-page";
import { useViewerSurface } from "./use-viewer-surface";

interface ViewerStageOptions {
  project: Project;
  data: SquintData;
  pages: ViewerPage;
  draft: Draft | null;
  /** Where the mode and the surface last picked are remembered: the project, or a shared link. */
  modeScope: string;
  /** Commenting is off (a shared link's closed review window). */
  locked: boolean;
  /** Live websites are on: for the workspace, or for a guest's link. */
  liveProxy: boolean;
  guest: boolean;
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
}

/**
 * What's on the stage: a website's live site (with live websites on) or its
 * frame check, the opening mode, and the surface (`useViewerSurface`); on the
 * live site, its pins' reports (`useLiveTracking`), Hide pins and Squiggy's moods. The
 * remembered mode, the surface pick and a phone's breakpoint are read after
 * hydration, and no live session is minted before it.
 */
export function useViewerStage({
  project,
  data,
  pages,
  draft,
  modeScope,
  locked,
  liveProxy,
  guest,
  backend,
  toast,
}: ViewerStageOptions) {
  const { source } = project;
  const website = source.kind === "url";
  // A guest's live session is the link's: every link's project has the same id here, and a
  // folder link opens several in one tab, so a ticket held for one must never open another.
  const session = guest ? modeScope : project.id;
  // Live websites (M5): the live site through Squint's proxy, in place of the plain frame.
  const live = useViewerLive({
    projectId: session,
    on: website && liveProxy,
    scope: modeScope,
    guest,
    backend,
    toast,
  });
  const liveApplies = live.state !== null;
  // With live websites on there's no plain frame, so nothing to check.
  const frame = useFrameCheck(website && !liveApplies ? source.url : null);
  // Storage is read after hydration, so the server's render and the first client one agree.
  const hydrated = useIsClient();
  const [stored] = useState(() => rememberedMode(modeScope));
  const remembered = hydrated ? stored : undefined;
  const view = useViewerSurface(
    project,
    data,
    pages,
    {
      mode: openingMode({
        website,
        draft: Boolean(draft),
        locked,
        remembered,
        frame: frame.state,
        live: liveApplies,
      }),
      snapshotId: draft?.snapshotId ?? null,
    },
    live.state,
    live,
  );
  const tracking = useLiveTracking({
    frame: live.frame,
    width: BREAKPOINT_WIDTH[view.breakpoint],
  });
  const hidePins = useHidePins(view.surface.kind === "live");
  const { surface } = view;
  useLiveSquiggy({
    projectId: project.id,
    session,
    fallback: liveApplies ? liveFallbackReason(live, guest) : null,
    route: surface.kind === "live" ? surface.route : null,
    breakpoint: view.breakpoint,
    comments: data.comments,
    anchors: tracking.anchors,
  });

  const saveScreenshot: ScreenshotHandler = async (image) => {
    const referenceUrl = source.kind === "url" ? source.url : source.referenceUrl;
    const pageId = surface.kind === "page" ? surface.page.id : null;
    const result = await backend.replaceWithImage(project.id, image, { referenceUrl, pageId });
    if (result.ok) view.showLatest();
    return result.ok ? null : result.error;
  };

  return { live, liveApplies, frame, view, saveScreenshot, tracking, hidePins };
}
