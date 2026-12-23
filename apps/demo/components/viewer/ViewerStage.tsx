"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode, Ref } from "react";
import { duration, ease } from "@/lib/motion";
import { findPage, pagesOf } from "@/lib/store/pages";
import type { CaptureState } from "@/lib/capture/use-capture";
import type { FrameCheck } from "@/lib/frame-check/use-frame-check";
import type { Project, Snapshot } from "@/lib/store/types";
import { ImageStage } from "./ImageStage";
import { LiveStage } from "./LiveStage";
import { SnapshotStage } from "./SnapshotStage";
import type { Surface } from "./surface";
import type { ScreenshotHandler } from "./types";
import type { LiveFrame } from "./use-live-frame";
import { UrlStage } from "./UrlStage";

interface ViewerStageProps {
  project: Project;
  surface: Surface;
  latest: Snapshot | null;
  /**
   * A website's frame check, for the plain frame's stage: with live websites off, whether the
   * site can be framed at all. Unused with them on, where the live site takes the frame's place.
   */
  frame: FrameCheck;
  overlay: ReactNode;
  imageRef: Ref<HTMLImageElement>;
  /** An image surface finished loading, so its pins are on screen; or the live site's layer came. */
  onReady: () => void;
  capture: CaptureState;
  onCapture: () => void;
  /** Width the live site is framed at (tablet and phone breakpoints); null for full width. */
  frameWidth: number | null;
  onShowLatest: () => void;
  onBrowse: () => void;
  onScreenshot: ScreenshotHandler | null;
  /**
   * The live session, with live websites on: the live site replaces the plain frame, and the
   * snapshot's controls are in the StageBar. Null with them off.
   */
  live: LiveFrame | null;
  /** The breakpoint's width, which the live site renders at. */
  liveWidth: number;
  /** Comment mode: the live frame leaves the Tab order (`LiveStage`). */
  commenting: boolean;
}

/** "page 2 of 3" on projects with several pages, else null. */
function pageLabel(project: Project, pageId: string): string | null {
  const total = pagesOf(project).length;
  const found = findPage(project, pageId);
  return found && total > 1 ? `page ${found.number} of ${total}` : null;
}

/**
 * The canvas for the current surface. A website's live frame stays mounted
 * under its snapshot, so going back to Browse doesn't reload the site. With
 * live websites on, that's the live site (once its session starts), with its
 * pins' popover and edge markers over it while it's on the stage; there's no
 * plain frame.
 */
export function ViewerStage({
  project,
  surface,
  latest,
  frame,
  overlay,
  imageRef,
  onReady,
  capture,
  onCapture,
  frameWidth,
  onShowLatest,
  onBrowse,
  onScreenshot,
  live,
  liveWidth,
  commenting,
}: ViewerStageProps) {
  const reduce = useReducedMotion();
  const { source } = project;
  const website = source.kind === "url";
  const snapshotStage =
    surface.kind === "snapshot" ? (
      <SnapshotStage
        snapshot={surface.snapshot}
        isLatest={website && surface.snapshot?.id === latest?.id}
        captureUrl={website ? source.url : null}
        capture={capture}
        onCapture={onCapture}
        onShowLatest={onShowLatest}
        showLatestLabel={website ? "Back to latest" : "Back to image"}
        showLatestPhoneLabel={website ? "Latest" : undefined}
        onScreenshot={onScreenshot}
        onBrowse={onBrowse}
        overlay={overlay}
        imageRef={imageRef}
        onReady={onReady}
        barInStageBar={live !== null}
      />
    ) : null;

  if (source.kind === "pages") {
    if (snapshotStage) return snapshotStage;
    // Each page fades in as it comes on stage, so a page change reads as one.
    return surface.kind === "page" ? (
      <motion.div
        key={surface.page.id}
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: duration.component, ease: ease.out }}
      >
        <ImageStage
          blobKey={surface.page.blobKey}
          projectName={project.name}
          pageLabel={pageLabel(project, surface.page.id)}
          overlay={overlay}
          imageRef={imageRef}
          onReady={onReady}
          onReplace={onScreenshot}
        />
      </motion.div>
    ) : null;
  }
  if (live) {
    return (
      <>
        {live.started ? (
          <LiveStage
            live={live}
            width={liveWidth}
            projectName={project.name}
            hidden={surface.kind !== "live"}
            commenting={commenting}
            onShown={onReady}
            overlay={surface.kind === "live" ? overlay : null}
          />
        ) : null}
        {snapshotStage}
      </>
    );
  }
  return (
    <>
      <UrlStage
        url={source.url}
        frame={frame}
        projectName={project.name}
        overlay={surface.kind === "frame" ? overlay : null}
        onScreenshot={onScreenshot}
        commentMode={surface.kind !== "frame"}
        frameWidth={frameWidth}
      />
      {snapshotStage}
    </>
  );
}
