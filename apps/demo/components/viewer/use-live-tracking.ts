import type { ParentMessage, PinReport, PinRequest } from "@pinpoint/live-overlay/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Comment } from "@/lib/store/types";
import { pinRequests } from "./live-pins";
import type { LiveFrame, LiveTrack } from "./use-live-frame";

/** With no report after a breakpoint change (no pins moved), the markers come back anyway. */
export const RESIZE_FALLBACK_MS = 600;
/** A card's reveal waits this long at most for its pin to be tracked (another page loading). */
export const REVEAL_WAIT_MS = 10_000;

const NO_REPORTS: ReadonlyMap<string, PinReport> = new Map();

/** What the overlay draws the markers with (`markers`, D14). */
export type MarkersMessage = Extract<ParentMessage, { type: "markers" }>;

interface LiveTrackingOptions {
  frame: LiveFrame;
  /** The breakpoint's width, which the frame renders at: a change resizes it (U12). */
  width: number;
}

/**
 * The live site's pins (M4, D14): the overlay tracks them and draws their markers in the page,
 * where its own scroll carries them; this keeps the parent's side in step. `reports` is the
 * overlay's last full report, which the edge markers and the open popover follow. Reports go on
 * `navigating`; the overlay keeps the next page's pins `pending` until it settles. `resizing`
 * runs from a breakpoint change to the next report (the markers fade, U12). `track`, `mark` and
 * `fit` send the pins, their markers and the frame's scale, each when it's changed and all of
 * them again whenever a new page says `ready`. `reveal` scrolls the site to a pin (U7), once
 * it's tracked. `onPick` hears a marker picked in the page, only ever one of the pins sent.
 */
export function useLiveTracking({ frame, width }: LiveTrackingOptions) {
  const [reports, setReports] = useState(NO_REPORTS);
  const [resizing, setResizing] = useState(false);
  const [shownWidth, setShownWidth] = useState(width);
  if (shownWidth !== width) {
    setShownWidth(width);
    setResizing(true);
  }
  const requested = useRef<PinRequest[]>([]);
  const requestedKey = useRef("");
  const marked = useRef<{ message: MarkersMessage; key: string } | null>(null);
  const scale = useRef<number | null>(null);
  /** The overlay said `ready` on the page loaded now. */
  const ready = useRef(false);
  const revealing = useRef<{ id: string; at: number } | null>(null);
  const picks = useRef(new Set<(id: string) => void>());
  const { post, listenPins, frameOf } = frame;

  const send = useCallback(
    (message: ParentMessage | null) => {
      if (message && ready.current) post(message);
    },
    [post],
  );

  const flushReveal = useCallback(() => {
    const wanted = revealing.current;
    if (!wanted || !ready.current) return;
    if (performance.now() - wanted.at > REVEAL_WAIT_MS) {
      revealing.current = null;
      return;
    }
    if (!requested.current.some((pin) => pin.id === wanted.id)) return;
    revealing.current = null;
    post({ type: "reveal", id: wanted.id });
  }, [post]);

  useEffect(
    () =>
      listenPins((message: LiveTrack) => {
        switch (message.type) {
          case "ready":
            ready.current = true;
            send({ type: "pins", pins: requested.current });
            send(marked.current?.message ?? null);
            send(scale.current === null ? null : { type: "scale", scale: scale.current });
            flushReveal();
            return;
          case "navigating":
            ready.current = false;
            setReports(NO_REPORTS);
            return;
          case "pins":
            setReports(new Map(message.pins.map((pin) => [pin.id, pin])));
            setResizing(false);
            return;
          case "pin-select":
            // The page shares the overlay's origin and can post anything: only a pin sent counts.
            if (!requested.current.some((pin) => pin.id === message.id)) return;
            picks.current.forEach((pick) => pick(message.id));
            return;
        }
      }),
    [listenPins, send, flushReveal],
  );

  useEffect(() => {
    if (!resizing) return;
    const timer = setTimeout(() => setResizing(false), RESIZE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [resizing]);

  /** Asks the overlay to track these pins (the stage's), when they've changed. */
  const track = useCallback(
    (pins: readonly Comment[]) => {
      const next = pinRequests(pins);
      const key = next.map((pin) => pin.id).join(" ");
      if (key === requestedKey.current) return;
      requestedKey.current = key;
      requested.current = next;
      send({ type: "pins", pins: next });
      flushReveal();
    },
    [send, flushReveal],
  );

  /** How the markers look, which is selected and open, and Hide pins, when that's changed. */
  const mark = useCallback(
    (message: MarkersMessage) => {
      const key = JSON.stringify(message);
      if (marked.current?.key === key) return;
      marked.current = { message, key };
      send(message);
    },
    [send],
  );

  /** The frame's scale on the stage, which the markers undo to stay 32 px on screen. */
  const fit = useCallback(
    (next: number) => {
      if (next <= 0 || next === scale.current) return;
      scale.current = next;
      send({ type: "scale", scale: next });
    },
    [send],
  );

  /** Scrolls the site to a comment's pin (U7): now, or once a page that tracks it is ready. */
  const reveal = useCallback(
    (id: string) => {
      revealing.current = { id, at: performance.now() };
      flushReveal();
    },
    [flushReveal],
  );

  /**
   * Focus back on a tracked pin's marker (its popover closed from the keyboard): the frame
   * takes it, then the overlay puts it on the marker. False for a pin it doesn't track.
   */
  const focusPin = useCallback(
    (id: string) => {
      const target = frameOf();
      if (!target || !ready.current || !requested.current.some((pin) => pin.id === id)) {
        return false;
      }
      target.focus({ preventScroll: true });
      post({ type: "focus-pin", id });
      return true;
    },
    [frameOf, post],
  );

  /** Hears the markers picked in the page; returns the way to stop. */
  const onPick = useCallback((pick: (id: string) => void) => {
    picks.current.add(pick);
    return () => {
      picks.current.delete(pick);
    };
  }, []);

  const anchors = useMemo(
    () => new Map([...reports].map(([id, report]) => [id, report.state])),
    [reports],
  );

  return { reports, anchors, resizing, track, mark, fit, reveal, onPick, focusPin };
}

export type LiveTracking = ReturnType<typeof useLiveTracking>;
