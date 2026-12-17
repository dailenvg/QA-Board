import { createFrameScheduler, layoutSignature, viewportSize } from "@pinpoint/widget/core";
import { readAnchor, type AnchorReading } from "./anchor-state";
import type { Post } from "./post";
import type { PinReport, PinRequest } from "./protocol";

/**
 * Tracks the parent's pins in the page (M4, D14): a full report
 * (`pins [{id, x, y, state}]`) at most once a frame, and only when something
 * moved or changed state; and `scroll {dy}` the moment the page scrolls, so
 * the parent can move its pins before the next full report. Watches only
 * while there are pins: scrolling (the page's and any scroller inside it),
 * resizing, DOM changes, and a slow poll for what moves without an event
 * (CSS animations, sticky headers).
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

export function trackPins(
  win: Window & typeof globalThis,
  post: Post,
  isSettled: () => boolean,
): PinTracker {
  let pins: PinRequest[] = [];
  let lastSignature = "";
  let lastScrollY = win.scrollY;
  let poll: number | null = null;
  const doc = win.document;

  const readAll = () => {
    const viewport = viewportSize(win);
    return pins.map((pin) => readAnchor(pin.anchor, viewport, isSettled(), doc));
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
    post({
      type: "pins",
      pins: pins.map((pin, index) => reportOf(pin, readings[index] as AnchorReading)),
    });
  };

  const scheduler = createFrameScheduler(report);
  const schedule = () => scheduler.schedule();
  const onScroll = (event: Event) => {
    if (event.target === doc || event.target === win) {
      const dy = win.scrollY - lastScrollY;
      lastScrollY = win.scrollY;
      if (dy !== 0) post({ type: "scroll", dy });
    }
    schedule();
  };
  const mutations = new win.MutationObserver(schedule);

  const watch = () => {
    lastScrollY = win.scrollY;
    win.addEventListener("scroll", onScroll, { capture: true, passive: true });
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
    win.removeEventListener("scroll", onScroll, { capture: true });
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
