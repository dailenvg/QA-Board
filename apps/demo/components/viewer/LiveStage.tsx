"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { duration, ease } from "@/lib/motion";
import { Skeleton } from "../ui/Skeleton";
import { LiveFitContext, type LiveFit } from "./live-fit";
import type { LiveFrame } from "./use-live-frame";

/**
 * The live frame's sandbox (D13). No `allow-popups`: new tabs go through the
 * viewer (`open-external`), never the frame, and no `allow-top-navigation`,
 * so a page's `top.location = …` stays inside it.
 */
export const LIVE_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads";

interface LiveStageProps {
  live: LiveFrame;
  /** The breakpoint's width: the site renders at it and is scaled to fit (D31). */
  width: number;
  projectName: string;
  /** Another surface is on the stage: the frame stays loaded, out of sight and the Tab order. */
  hidden: boolean;
  /**
   * Comment mode (M3, D34): the frame leaves the Tab order, so focus stays in the viewer, on its
   * crosshair layer; a click or tap in the page still places a pin there.
   */
  commenting: boolean;
  /**
   * What the viewer keeps over the frame's box (`LivePins`): the edge markers and the open pin's
   * popover. Null while it's hidden.
   */
  overlay: ReactNode;
  /**
   * What's drawn over the frame came on the stage (a first page, or back from another surface):
   * a focus that waited for Comment mode's crosshair layer can land now (`useCanvasFocus`).
   */
  onShown: () => void;
}

interface Fit {
  scale: number;
  /** The stage's own size, in px. */
  width: number;
  height: number;
}

/** Scale to fit the stage's width, never above 1, so the site lays out at its real width. */
function useFit(width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit>({ scale: 1, width, height: 0 });
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const { clientWidth, clientHeight } = box;
      if (clientWidth === 0) return;
      setFit({
        scale: Math.min(1, clientWidth / width),
        width: clientWidth,
        height: clientHeight,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [width]);
  return [ref, fit] as const;
}

/**
 * The live site on the stage (M2): an iframe at the breakpoint's real width,
 * scaled down to fit and centred, as tall as the stage. Switching breakpoint
 * only resizes it, so the page and its state stay. A skip link leads past it
 * (U27); a skeleton covers it until the page says it's there. The pins'
 * markers are in the page (the overlay's); what the viewer keeps of them, the
 * edge markers and the popover, goes over the frame's box, unclipped, so a
 * popover can reach past a narrow breakpoint, and learns the frame's scale and
 * viewport from `LiveFitContext`.
 */
export function LiveStage({
  live,
  width,
  projectName,
  hidden,
  commenting,
  overlay,
  onShown,
}: LiveStageProps) {
  const reduce = useReducedMotion();
  const { src, load, attachFrame, onFrameLoad, loading } = live;
  const [ref, fit] = useFit(width);
  const afterId = useId();
  const afterRef = useRef<HTMLSpanElement>(null);
  const shownWidth = width * fit.scale;
  const left = Math.max(0, (fit.width - shownWidth) / 2);
  const narrower = shownWidth < fit.width;
  const frameHeight = fit.scale > 0 ? fit.height / fit.scale : fit.height;
  const drawnOver = Boolean(src && overlay);
  const latestShown = useRef(onShown);
  useEffect(() => {
    latestShown.current = onShown;
  });
  useEffect(() => {
    if (drawnOver) latestShown.current();
  }, [drawnOver]);
  const shown: LiveFit = useMemo(
    () => ({ scale: fit.scale, viewport: { width, height: frameHeight } }),
    [fit.scale, width, frameHeight],
  );

  return (
    <div
      ref={ref}
      hidden={hidden}
      data-testid="live-stage"
      data-scale={fit.scale.toFixed(3)}
      // As tall as the stage and no taller, so a landscape phone's short stage still shows the
      // site's whole frame; the site scrolls inside it.
      className="relative h-full min-h-0 w-full overflow-hidden"
    >
      <a
        href={`#${afterId}`}
        onClick={(event) => {
          event.preventDefault();
          afterRef.current?.focus();
        }}
        className="sr-only z-20 rounded-pill bg-card px-4 py-2 text-body font-semibold text-ink shadow-float focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:inline-flex focus:min-h-11 focus:items-center"
      >
        {LIVE_COPY.skip}
      </a>
      {src ? (
        <div
          // overflow-clip: the frame's layout box is taller than this when it's scaled down, and
          // the site's own scroll to a pin would scroll an overflow-hidden box too, for good.
          className={`absolute top-0 overflow-clip ${narrower ? "rounded-panel shadow-float ring-1 ring-line" : ""}`}
          style={{ left, width: shownWidth, height: fit.height }}
        >
          <iframe
            key={load}
            ref={attachFrame}
            src={src}
            title={LIVE_COPY.frameTitle(projectName)}
            sandbox={LIVE_SANDBOX}
            referrerPolicy="no-referrer"
            data-testid="live-frame"
            tabIndex={commenting ? -1 : undefined}
            onLoad={onFrameLoad}
            className="origin-top-left border-0 bg-card"
            style={{
              width,
              height: frameHeight,
              transform: fit.scale === 1 ? undefined : `scale(${fit.scale})`,
            }}
          />
        </div>
      ) : null}
      {drawnOver ? (
        <div
          // Rounded as the frame (or, full width, the stage) is, so Comment mode's ring fits it.
          className="pointer-events-none absolute top-0 rounded-panel"
          style={{ left, width: shownWidth, height: fit.height }}
        >
          <LiveFitContext value={shown}>{overlay}</LiveFitContext>
        </div>
      ) : null}
      <span ref={afterRef} id={afterId} tabIndex={-1} className="sr-only" />
      <p role="status" className="sr-only">
        {loading ? LIVE_COPY.loading : ""}
      </p>
      <AnimatePresence>
        {loading ? (
          <motion.div
            key="live-skeleton"
            aria-hidden="true"
            data-testid="live-skeleton"
            initial={false}
            animate={{ opacity: 1 }}
            // A fade either way; shorter when motion is reduced.
            exit={{
              opacity: 0,
              transition: {
                duration: reduce ? duration.micro : duration.component,
                ease: ease.out,
              },
            }}
            // Only a picture of what's coming: it never takes the clicks meant for the site, as it
            // fades out over the page that's already there.
            className="pointer-events-none absolute inset-0 flex flex-col gap-3 bg-card p-6"
          >
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-6 w-2/3" />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
