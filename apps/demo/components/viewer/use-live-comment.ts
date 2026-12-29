import { useCallback, useEffect, useRef } from "react";
import { sameRoute, type CommentLive } from "@/lib/live/comment-live";
import type { SCREENSHOT_FAILURES } from "@/lib/live/messages";
import type { Breakpoint } from "@/lib/store/breakpoints";
import type { LiveFrame, LivePlacing } from "./use-live-frame";

/** A capture still unanswered after this is given up: the overlay's own limit is 10 s. */
export const CAPTURE_WAIT_MS = 12_000;

export type ScreenshotFailure = (typeof SCREENSHOT_FAILURES)[number];

/** The overlay's answer to a capture: the PNG's bytes, or why there are none. */
export type CaptureAnswer = { bytes: Uint8Array } | { failed: ScreenshotFailure };

interface LiveCommentOptions {
  /** The live session; null with live websites off. */
  frame: LiveFrame | null;
  /** Comment mode, with the live site on the stage. */
  commenting: boolean;
  /** The breakpoint the frame renders at, which a pin placed now is stored with (M2). */
  breakpoint: Breakpoint;
  /** The live site's page now, as the overlay last reported it; null off the live site. */
  route: string | null;
  /** A pin placed in the page in Comment mode: the draft starts there. */
  onPlaced: (live: CommentLive) => void;
  /**
   * A live pin is being placed again (W47b, `usePlaceAgain`): the page takes clicks as in
   * Comment mode, whatever the mode, and a pin placed goes here rather than to a draft. Null
   * otherwise.
   */
  placingAgain?: ((live: CommentLive) => void) | null;
}

/**
 * Commenting on the live site (D50 lifted): the overlay is told the mode
 * whenever it changes and whenever a new page says `ready`, so a click in the
 * page places a pin only in Comment mode. A `pin-placed` starts a draft only
 * then, too (§4.10), and only on the page on the stage now: the page shares the
 * overlay's origin and can post one any time, for any route. `capture` asks the overlay for its viewport when a comment is sent
 * (D17, S18), and resolves with the PNG's bytes, or why there are none (it failed, or never
 * came). Each has a number its answer carries, so a late one is never taken for the next's. While a pin is placed again (`placingAgain`), the page takes clicks in either
 * mode, and the pin placed goes there instead of starting a draft.
 */
export function useLiveComment({
  frame,
  commenting,
  breakpoint,
  route: current,
  onPlaced,
  placingAgain = null,
}: LiveCommentOptions) {
  const placing = commenting || placingAgain !== null;
  const latest = useRef({ placing, breakpoint, current, onPlaced, placingAgain });
  useEffect(() => {
    latest.current = { placing, breakpoint, current, onPlaced, placingAgain };
  });
  const waiting = useRef(new Map<number, (answer: CaptureAnswer) => void>());
  const captures = useRef(0);
  const post = frame?.post;
  const listenPins = frame?.listenPins;
  const listenPlacing = frame?.listenPlacing;

  useEffect(() => {
    post?.({ type: "mode", mode: placing ? "comment" : "browse" });
  }, [post, placing]);

  useEffect(
    () =>
      listenPins?.((message) => {
        if (message.type !== "ready") return;
        post?.({ type: "mode", mode: latest.current.placing ? "comment" : "browse" });
      }),
    [listenPins, post],
  );

  useEffect(
    () =>
      listenPlacing?.((message: LivePlacing) => {
        if (message.type === "capture-result") {
          const settle = waiting.current.get(message.id ?? 0);
          if ("bytes" in message) settle?.({ bytes: message.bytes });
          else settle?.({ failed: message.reason ?? "other" });
          return;
        }
        if (message.type !== "pin-placed" || !latest.current.placing) return;
        const { anchor, route, viewport } = message;
        const here = latest.current.current;
        if (here === null || !sameRoute(route, here)) return;
        const placed = { route, anchor, viewport, breakpoint: latest.current.breakpoint };
        if (latest.current.placingAgain) latest.current.placingAgain(placed);
        else latest.current.onPlaced(placed);
      }),
    [listenPlacing],
  );

  const capture = useCallback(
    () =>
      new Promise<CaptureAnswer>((resolve) => {
        const id = (captures.current += 1);
        if (!post?.({ type: "capture", id })) {
          resolve({ failed: "other" });
          return;
        }
        const settle = (answer: CaptureAnswer) => {
          clearTimeout(timer);
          waiting.current.delete(id);
          resolve(answer);
        };
        const timer = setTimeout(() => settle({ failed: "timeout" }), CAPTURE_WAIT_MS);
        waiting.current.set(id, settle);
      }),
    [post],
  );

  return { capture };
}

export type LiveComment = ReturnType<typeof useLiveComment>;
