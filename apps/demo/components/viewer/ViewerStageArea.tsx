"use client";

import { AnimatePresence } from "motion/react";
import type { ReactNode, RefObject } from "react";
import type { FrameCheck } from "@/lib/frame-check/use-frame-check";
import { BREAKPOINT_WIDTH } from "@/lib/store/breakpoints";
import { pagesOf } from "@/lib/store/pages";
import type { CommentCounts } from "@/lib/store/status";
import type { Comment, Project } from "@/lib/store/types";
import { DraftComposer, type DraftComposerProps } from "./DraftComposer";
import { PageStrip } from "./PageStrip";
import { PinMoveBar } from "./PinMoveBar";
import { PlaceAgainBar } from "./PlaceAgainBar";
import { SnapshotBar, SnapshotNotes } from "./SnapshotBar";
import { StageBar } from "./StageBar";
import { StageZoom } from "./StageZoom";
import type { ScreenshotHandler } from "./types";
import type { HidePins } from "./use-hide-pins";
import type { usePinMove } from "./use-pin-move";
import type { PlaceAgain } from "./use-place-again";
import { liveNoticeLine, useLivePages, type useViewerLive } from "./use-viewer-live";
import type { ViewerPage } from "./use-viewer-page";
import type { useViewerSurface } from "./use-viewer-surface";
import { ViewerSiteAccess } from "./ViewerSiteAccess";
import { ViewerStage } from "./ViewerStage";

/**
 * A phone held sideways can have a stage barely taller than a pin. Scroll padding that leaves less
 * than the pin's 44px makes the browser line up its far edge, out of view, so there the bottom's
 * gives way: it's what the stage has over a pin and the 8px above it (a selected pin grows up into
 * them), up to the zoom control's 72px.
 */
const SHORT_STAGE =
  "sideways-phone:scroll-pt-2 sideways-phone:scroll-pb-[clamp(0px,calc(var(--stage-height,100dvh)-3.25rem),4.5rem)]";

interface ViewerStageAreaProps {
  project: Project;
  /** The project's comments, for the live site's route menu. */
  comments: readonly Comment[];
  pages: ViewerPage;
  severalPages: boolean;
  /** Each page's comment counts, for the page strip. */
  perPage: ReadonlyMap<string, CommentCounts>;
  view: ReturnType<typeof useViewerSurface>;
  /**
   * A website's frame check, for the plain frame's stage: with live websites off, whether the
   * site can be framed at all. Unused with them on, where the live site takes the frame's place.
   */
  frame: FrameCheck;
  /** The live website, with live websites on for this website; null otherwise. */
  live: ReturnType<typeof useViewerLive> | null;
  /** The StageBar, where Escape from inside the live frame lands (`useLiveFocus`). */
  barRef: RefObject<HTMLDivElement | null>;
  canvasAreaRef: RefObject<HTMLElement | null>;
  imageRef: RefObject<HTMLImageElement | null>;
  /** The pins and the open pin's popover, over the stage. */
  overlay: ReactNode;
  /**
   * A kept draft's composer (W54), in the corner: drawn here, off the stage, it stays mounted
   * with focus in it as the stage changes from the live site to the snapshot.
   */
  kept: DraftComposerProps;
  /** An image surface finished loading, so its pins are on screen. */
  onReady: () => void;
  onBrowse: () => void;
  onScreenshot: ScreenshotHandler | null;
  pinMove: ReturnType<typeof usePinMove>;
  /** A live pin placed again (W47b): its bar, and the frame out of the Tab order as in Comment mode. */
  placeAgain: Pick<PlaceAgain, "placing" | "cancel">;
  /** Hide pins on the live site (U36). */
  hidePins: HidePins;
  /** Commenting is locked (a shared link's closed, paused or finished review): W60 says so. */
  commentLocked: boolean;
}

/**
 * The stage's column: the page strip, the bar over the stage with live
 * websites on (Live site or Snapshot, and each one's controls), and the stage
 * itself under its zoom, with the bar for a pin in move mode or a live pin placed again. With live
 * websites on, the stage holds the live site's frame (zoom hidden, the site
 * scrolling inside it) or the snapshot; with them off, the site's own frame in
 * Browse, after its frame check. Site access, where it's offered, opens from
 * the bar and CaptureFailed (`ViewerSiteAccess`).
 */
export function ViewerStageArea({
  project,
  comments,
  pages,
  severalPages,
  perPage,
  view,
  frame,
  live,
  barRef,
  canvasAreaRef,
  imageRef,
  overlay,
  kept,
  onReady,
  onBrowse,
  onScreenshot,
  pinMove,
  placeAgain,
  hidePins,
  commentLocked,
}: ViewerStageAreaProps) {
  const { mode, surface, breakpoint } = view;
  const website = project.source.kind === "url";
  const livePages = useLivePages(comments);
  /** The comment in move mode, for its bar. */
  const moving = pinMove.lift?.kind === "move" ? pinMove.lift : null;
  // The snapshot bar is sticky at the top of the canvas; keep focused and scrolled-to pins
  // below it rather than under it (WCAG 2.4.11). A failure or partial-page notice under the
  // bar sticks with it, up to three lines on a phone, so the inset grows while one shows.
  // On a phone held sideways the bar isn't stuck, so there's only a small gap (`SHORT_STAGE`).
  const lastCapture = view.capture.state;
  const barNotice =
    lastCapture.status === "failed" || (lastCapture.status === "idle" && lastCapture.partial);
  const scrollInset =
    surface.kind !== "snapshot" || live ? "" : barNotice ? "scroll-pt-40" : "scroll-pt-28";
  /** Site access was saved or removed (U19): the live site and a failed first capture try again. */
  const siteAccessChanged = () => {
    live?.frame.renew();
    if (lastCapture.status === "failed") view.capture.capture();
  };

  return (
    <ViewerSiteAccess project={project} onChanged={siteAccessChanged}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {severalPages ? (
          <PageStrip
            pages={pagesOf(project)}
            number={pages.number}
            counts={perPage}
            onSelect={pages.selectPage}
            onStep={pages.step}
          />
        ) : null}
        {live ? (
          <StageBar
            barRef={barRef}
            shown={surface.kind === "live" ? "live" : "snapshot"}
            onPick={live.choose}
            live={
              surface.kind === "live"
                ? {
                    route: live.frame.route,
                    back: live.frame.back,
                    forward: live.frame.forward,
                    pages: livePages,
                    onNavigate: live.frame.navigate,
                    onReload: live.frame.reload,
                    reloading: live.frame.reloading,
                    pinsHidden: hidePins.hidden,
                    onTogglePins: hidePins.toggle,
                  }
                : null
            }
            snapshot={
              surface.kind === "snapshot" && surface.snapshot ? (
                <SnapshotBar
                  embedded
                  snapshot={surface.snapshot}
                  isLatest={surface.snapshot.id === view.latest?.id}
                  onRefresh={view.capture.capture}
                  capture={view.capture.state}
                  onShowLatest={view.showLatest}
                  showLatestLabel="Back to latest"
                  showLatestPhoneLabel="Latest"
                />
              ) : null
            }
            snapshotNotes={
              surface.kind === "snapshot" && surface.snapshot ? (
                <SnapshotNotes
                  embedded
                  capture={view.capture.state}
                  isLatest={surface.snapshot.id === view.latest?.id}
                />
              ) : null
            }
            onBackToLive={surface.kind === "snapshot" ? live.backToLive : null}
            pinsStatus={hidePins.status}
            notice={liveNoticeLine(live, commentLocked)}
            retrying={live.frame.retrying}
            onRetry={live.frame.retry}
            onUseSnapshot={live.chooseSnapshot}
            onReloadAfterEnd={live.frame.reload}
            reloadingAfterEnd={live.frame.reloading}
          />
        ) : null}
        <StageZoom
          scroller={canvasAreaRef}
          zoomable={surface.kind === "page" || (surface.kind === "snapshot" && !!surface.snapshot)}
        >
          {/*
           * Not a CSS container (see `StageZoom`), so the docked composer and pin popover stay
           * fixed to the screen. Scroll padding at the bottom keeps scrolled-to pins clear of
           * the zoom control (its inset plus its height).
           */}
          <main
            id="main"
            ref={canvasAreaRef}
            data-testid="canvas-area"
            data-pin-bounds
            data-mode={mode}
            data-surface={surface.kind}
            // The live site scrolls inside its own frame, so the stage doesn't.
            className={`relative min-h-0 min-w-0 flex-1 scroll-pb-16 rounded-panel bg-tile sm:scroll-pb-18 ${
              surface.kind === "live" ? "overflow-hidden" : "overflow-auto"
            } ${scrollInset} ${SHORT_STAGE}`}
          >
            <ViewerStage
              project={project}
              surface={surface}
              latest={view.latest}
              frame={frame}
              overlay={overlay}
              imageRef={imageRef}
              onReady={onReady}
              capture={view.capture.state}
              onCapture={view.capture.capture}
              frameWidth={website && breakpoint !== "desktop" ? BREAKPOINT_WIDTH[breakpoint] : null}
              onShowLatest={view.showLatest}
              onBrowse={onBrowse}
              onScreenshot={onScreenshot}
              live={live ? live.frame : null}
              liveWidth={BREAKPOINT_WIDTH[breakpoint]}
              commenting={mode === "comment" || placeAgain.placing !== null}
            />
          </main>
          <DraftComposer {...kept} />
          <AnimatePresence>
            {moving ? (
              <PinMoveBar
                key="pin-move-bar"
                number={moving.number}
                moved={moving.at.x !== moving.from.x || moving.at.y !== moving.from.y}
                onSave={pinMove.save}
                onCancel={pinMove.cancel}
              />
            ) : null}
          </AnimatePresence>
          <PlaceAgainBar placing={placeAgain.placing !== null} onCancel={placeAgain.cancel} />
        </StageZoom>
      </div>
    </ViewerSiteAccess>
  );
}
