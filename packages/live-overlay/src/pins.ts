import { createFrameScheduler, layoutSignature, viewportSize } from "@pinpoint/widget/core";
import { readAnchor, type AnchorReading } from "./anchor-state";
import type { Post } from "./post";
import type { PinReport, PinRequest } from "./protocol";

/**
 * Tracks the parent's pins in the page (M4, D14): a full report
 * (`pins [{id, x, y, state}]`) at most once a frame, and only when something
 * moved or changed state, to the parent and to `onReport` (the markers drawn
 * in the page). Watches only while there are pins: scrolling (the page's and
 * any scroller inside it), resizing, DOM changes, and a slow poll for what
 * moves without an event (CSS animations, sticky headers). `own` is the
 * overlay's marker layer, which the covered check looks past.
 */

/** How often positions are checked with no event to prompt it. */
const POLL_MS = 500;

export interface PinTracker {
  setPins: (pins: PinRequest[]) => void;
  /** Reports now if anything changed (the page settled, a route changed). */
  refresh: () => void;
  find: (id: string) => PinRequest | undefined;
  /** The boxes of the pins' elements, for the settle signature. */
  rects: () => Array<DOMRect | null>;
}

function reportOf(pin: PinRequest, reading: AnchorReading): PinReport {
  return { id: pin.id, x: reading.x, y: reading.y, state: reading.state };
}

export interface TrackOptions {
  onReport?: (reports: PinReport[]) => void;
  own?: () => Element | null;
}

export function trackPins(
  win: Window & typeof globalThis,
  post: Post,
  isSettled: () => boolean,
  { onReport, own }: TrackOptions = {},
): PinTracker {
  let pins: PinRequest[] = [];
  let lastSignature = "";
  let poll: number | null = null;
  const doc = win.document;

  const readAll = () => {
    const viewport = viewportSize(win);
    const layer = own?.() ?? null;
    return pins.map((pin) => readAnchor(pin.anchor, viewport, isSettled(), doc, layer));
  };

  const report = () => {
    const readings = readAll();
    const visual = win.visualViewport;
    const signature =
      layoutSignature({
        viewport: viewportSize(win),
        visual: visual
          ? { width: visual.width, height: visual.height, offsetTop: visual.offsetTop }
          : null,
        points: readings.map((reading) => ({
          x: reading.x,
          y: reading.y,
          detached: reading.state !== "attached",
        })),
        rects: [],
      }) +
      readings.map((reading) => reading.state).join(",") +
      pins.map((pin) => pin.id).join(",");
    if (signature === lastSignature) return;
    lastSignature = signature;
    const reports = pins.map((pin, index) => reportOf(pin, readings[index] as AnchorReading));
    onReport?.(reports);
    post({ type: "pins", pins: reports });
  };

  const scheduler = createFrameScheduler(report);
  const schedule = () => scheduler.schedule();
  const mutations = new win.MutationObserver(schedule);

  const watch = () => {
    win.addEventListener("scroll", schedule, { capture: true, passive: true });
    win.addEventListener("resize", schedule);
    win.visualViewport?.addEventListener("resize", schedule);
    mutations.observe(doc, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    poll = win.setInterval(schedule, POLL_MS);
  };
  const unwatch = () => {
    win.removeEventListener("scroll", schedule, { capture: true });
    win.removeEventListener("resize", schedule);
    win.visualViewport?.removeEventListener("resize", schedule);
    mutations.disconnect();
    if (poll !== null) win.clearInterval(poll);
    poll = null;
    scheduler.cancel();
  };

  return {
    setPins(next) {
      if (pins.length === 0 && next.length > 0) watch();
      if (pins.length > 0 && next.length === 0) unwatch();
      pins = next;
      lastSignature = "";
      report();
    },
    refresh: report,
    find: (id) => pins.find((pin) => pin.id === id),
    rects: () => readAll().map((reading) => reading.rect),
  };
}
