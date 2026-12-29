import type { ParentMessage, PinReport, PinRequest } from "@pinpoint/live-overlay/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newId } from "@/lib/store/id";
import type { Comment } from "@/lib/store/types";
import { inView, isDrawn, pinRequests, type FrameViewport } from "./live-pins";
import type { PinPoint } from "./types";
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
 * it's tracked. `onPick` hears a marker picked in the page, only ever one of the comments'
 * pins sent. A draft placed on the live site is tracked too (U32), with no marker: the
 * viewer draws it, and `pointOf` says where it is now, for its crop. The page never learns the
 * draft's id, the comment's to be: the frame tracks it under an id of its own, new each time
 * it's tracked afresh, and its reports come back under the draft's. Once it's posted and no
 * longer tracked, the comment goes by its own id. `frame` is the session they're tracked in, for
 * what else talks to its overlay.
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
  /** The comments' pins among `requested`: the only ones a marker can be picked for. */
  const pickable = useRef(new Set<string>());
  const requestedKey = useRef("");
  const lastReports = useRef(NO_REPORTS);
  /** The frame's viewport as shown, in CSS px, for turning reports into % of it. */
  const viewport = useRef<FrameViewport>({ width: 0, height: 0 });
  const marked = useRef<{ message: MarkersMessage; key: string } | null>(null);
  const scale = useRef<number | null>(null);
  /** The overlay said `ready` on the page loaded now. */
  const ready = useRef(false);
  const revealing = useRef<{ id: string; at: number; bottomInset: number } | null>(null);
  const picks = useRef(new Set<(id: string) => void>());
  /**
   * The draft last tracked, and the id the frame knows it by. Once it isn't `tracked`, the frame
   * is sent that id no more: it only says whose a late report is.
   */
  const drafted = useRef<{ id: string; inFrame: string; tracked: boolean } | null>(null);
  const { post, listenPins, frameOf } = frame;
  const toFrame = (id: string) =>
    drafted.current?.tracked && drafted.current.id === id ? drafted.current.inFrame : id;
  const fromFrame = (id: string) => (drafted.current?.inFrame === id ? drafted.current.id : id);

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
    const id = toFrame(wanted.id);
    if (!requested.current.some((pin) => pin.id === id)) return;
    revealing.current = null;
    const { bottomInset } = wanted;
    post(bottomInset > 0 ? { type: "reveal", id, bottomInset } : { type: "reveal", id });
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
            lastReports.current = NO_REPORTS;
            setReports(NO_REPORTS);
            return;
          case "pins": {
            const next = new Map(
              message.pins.map((pin) => {
                const id = fromFrame(pin.id);
                return [id, { ...pin, id }];
              }),
            );
            lastReports.current = next;
            setReports(next);
            setResizing(false);
            return;
          }
          case "pin-select":
            // The page shares the overlay's origin and can post anything: only a pin sent counts.
            if (!pickable.current.has(message.id)) return;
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

  /** Asks the overlay to track these pins (the stage's) and the draft's, when they've changed. */
  const track = useCallback(
    (pins: readonly Comment[], draft: PinRequest | null = null) => {
      const comments = pinRequests(pins);
      if (!draft) {
        if (drafted.current) drafted.current.tracked = false;
      } else if (!drafted.current?.tracked || drafted.current.id !== draft.id) {
        drafted.current = { id: draft.id, inFrame: `draft-${newId()}`, tracked: true };
      }
      const next = draft ? [...comments, { ...draft, id: toFrame(draft.id) }] : comments;
      const key = JSON.stringify(next);
      if (key === requestedKey.current) return;
      requestedKey.current = key;
      requested.current = next;
      pickable.current = new Set(comments.map((pin) => pin.id));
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

  /**
   * The frame's scale on the stage, which the markers undo to stay 32 px on screen, and its
   * viewport in CSS px.
   */
  const fit = useCallback(
    (next: number, shown: FrameViewport) => {
      viewport.current = shown;
      if (next <= 0 || next === scale.current) return;
      scale.current = next;
      send({ type: "scale", scale: next });
    },
    [send],
  );

  /**
   * Scrolls the site to a tracked pin (U7), a comment's or the draft's: now, or once a page that
   * tracks it is ready. `bottomInset`: the frame's CSS px covered at its bottom (a phone's
   * docked composer), which the pin is kept above.
   */
  const reveal = useCallback(
    (id: string, bottomInset = 0) => {
      revealing.current = { id, at: performance.now(), bottomInset };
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

  /** Where a tracked pin is now, in % of the frame, while it's drawn on its element; else null. */
  const pointOf = useCallback((id: string): PinPoint | null => {
    const report = lastReports.current.get(id);
    const { width, height } = viewport.current;
    if (!report || !isDrawn(report.state) || width <= 0 || height <= 0) return null;
    return { x: (report.x / width) * 100, y: (report.y / height) * 100 };
  }, []);

  /** Whether a tracked pin is drawn on its element and in view now, top to bottom. */
  const shows = useCallback(
    (id: string) => {
      const at = pointOf(id);
      return at !== null && inView({ at });
    },
    [pointOf],
  );

  /** Whether a tracked pin is drawn on its element, but scrolled out of view now. */
  const isOutOfView = useCallback(
    (id: string) => {
      const at = pointOf(id);
      return at !== null && !inView({ at });
    },
    [pointOf],
  );

  /** The frame's viewport as last shown, in CSS px. */
  const frameViewport = useCallback(() => viewport.current, []);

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

  return {
    /** The live session the pins are tracked in. */
    frame,
    reports,
    anchors,
    resizing,
    track,
    mark,
    fit,
    reveal,
    onPick,
    focusPin,
    pointOf,
    shows,
    isOutOfView,
    frameViewport,
  };
}

export type LiveTracking = ReturnType<typeof useLiveTracking>;
