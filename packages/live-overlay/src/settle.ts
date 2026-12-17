/**
 * When a page has settled (D33, S1): its layout signature hasn't changed for
 * `QUIET_MS`, or `CAP_MS` have passed since it started, whichever comes
 * first. Sampled on a timer rather than on every frame: a page still loading
 * doesn't need frame accuracy, and a timer keeps working in a frame the
 * browser has stopped painting.
 */

import { layoutSignature, viewportSize } from "@pinpoint/widget/core";

export const SETTLE_QUIET_MS = 500;
export const SETTLE_CAP_MS = 2000;
const SAMPLE_MS = 100;

/** What a page's layout comes to: the viewport, the document's size and the given boxes. */
export function pageSignature(win: Window, rects: ReadonlyArray<DOMRect | null>): string {
  const root = win.document.documentElement;
  return layoutSignature({
    viewport: viewportSize(win),
    visual: null,
    points: [],
    rects: [{ left: 0, top: 0, width: root.scrollWidth, height: root.scrollHeight }, ...rects],
  });
}

export interface Settle {
  /** Starts over (a new route): not settled until the page holds still again. */
  restart: () => void;
  isSettled: () => boolean;
  stop: () => void;
}

export function watchSettle(win: Window, signature: () => string, onSettled: () => void): Settle {
  let settled = false;
  let timer: number | null = null;
  let last = "";
  let stillFor = 0;
  let elapsed = 0;

  const stop = () => {
    if (timer !== null) win.clearInterval(timer);
    timer = null;
  };
  const settle = () => {
    stop();
    settled = true;
    onSettled();
  };
  const sample = () => {
    const current = signature();
    elapsed += SAMPLE_MS;
    stillFor = current === last ? stillFor + SAMPLE_MS : 0;
    last = current;
    if (stillFor >= SETTLE_QUIET_MS || elapsed >= SETTLE_CAP_MS) settle();
  };
  const restart = () => {
    stop();
    settled = false;
    last = signature();
    stillFor = 0;
    elapsed = 0;
    timer = win.setInterval(sample, SAMPLE_MS);
  };

  return { restart, isSettled: () => settled, stop };
}
