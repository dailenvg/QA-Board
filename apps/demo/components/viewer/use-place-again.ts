import { useEffect, useRef, useState, type RefObject } from "react";
import { sameRoute, type CommentLive } from "@/lib/live/comment-live";
import type { Comment } from "@/lib/store/types";
import { useShortcut } from "@/lib/use-shortcut";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import { PLACE_AGAIN_COPY as COPY } from "./place-again-copy";
import type { LiveFrame, LiveRelay } from "./use-live-frame";

/** A live pin being placed again: its comment, its number as shown, and its page. */
export interface PlacingAgain {
  id: string;
  number: string;
  route: string;
}

/** The Place again button of the comment's popover, where focus goes back after a cancel. */
export const placeAgainSelector = (id: string) => `[data-place-again="${CSS.escape(id)}"]`;

/**
 * Whether a pin placed in the page now places `placing`'s comment again: only while it's being
 * placed, and only on its own page. The page shares the overlay's origin and can post a
 * `pin-placed` any time, for any route, so nothing else counts.
 */
export function placesAgain(placing: PlacingAgain | null, placed: CommentLive): boolean {
  return placing !== null && sameRoute(placed.route, placing.route);
}

interface PlaceAgainOptions {
  backend: Pick<ViewerBackend, "placeCommentAgain">;
  toast: (toast: ToastInput) => void;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
  /** The live session, for Escape pressed inside the site; null with live websites off. */
  frame: Pick<LiveFrame, "listen"> | null;
  /** The crosshair layer (`LiveCommentOverlay`), which takes focus while placing. */
  overlayRef: RefObject<HTMLElement | null>;
}

/**
 * Placing a live pin again (W47b, D18): from a missing pin's popover, its author or the owner
 * picks the element it belongs on now, by pointer, tap or the keyboard's crosshair, as a new
 * comment is placed (no drag). Placing starts only from that button, so a `pin-placed` from the
 * page alone never moves a pin (`placesAgain`). The first placement on the comment's page ends
 * it, with the pin's new place saved at once (rolled back if refused) and a toast once the
 * server has it, without Undo. Escape, here or inside the site, cancels, and focus goes
 * straight back to the button, never through the StageBar, where the layer sends focus as it
 * leaves. `release` lets go quietly, when the pin leaves the stage.
 */
export function usePlaceAgain({ backend, toast, numberOf, frame, overlayRef }: PlaceAgainOptions) {
  const [placing, setPlacing] = useState<PlacingAgain | null>(null);
  /** As set, before the next render: Escape can reach this from two listeners at once. */
  const current = useRef<PlacingAgain | null>(null);
  /**
   * Placing just ended. The crosshair layer stays one more frame, so focus moves straight from
   * it to the popover that's back (which takes focus as it opens), or after a cancel to its
   * Place again button (`focus`, the comment's id). It never passes through the StageBar, where
   * the layer sends focus if it leaves while focused.
   */
  const [ending, setEnding] = useState<{ focus: string | null } | null>(null);
  useEffect(() => {
    if (!ending) return;
    if (ending.focus !== null) {
      document
        .querySelector<HTMLElement>(placeAgainSelector(ending.focus))
        ?.focus({ preventScroll: true });
    }
    const frame = requestAnimationFrame(() => setEnding(null));
    return () => cancelAnimationFrame(frame);
  }, [ending]);

  /** Ends placing; `toButton`: focus goes back to the Place again button (a cancel). */
  const end = (toButton: boolean) => {
    const left = current.current;
    current.current = null;
    setPlacing(null);
    if (left) setEnding({ focus: toButton ? left.id : null });
    return left;
  };

  const cancel = () => void end(true);

  const start = (comment: Comment) => {
    if (!comment.live) return;
    const next = { id: comment.id, number: numberOf(comment.id), route: comment.live.route };
    current.current = next;
    setPlacing(next);
    // Once the crosshair layer is there: in Browse it comes with the placing.
    requestAnimationFrame(() => overlayRef.current?.focus({ preventScroll: true }));
  };

  const place = (live: CommentLive) => {
    if (!placesAgain(current.current, live)) return;
    const left = end(false);
    if (!left) return;
    void backend
      .placeCommentAgain(left.id, live)
      .then((result) =>
        toast(
          result.ok
            ? { message: COPY.placed(left.number) }
            : { tone: "error", message: COPY.failed },
        ),
      );
  };

  const cancelRef = useRef(cancel);
  useEffect(() => {
    cancelRef.current = cancel;
  });
  const listen = frame?.listen;
  const active = placing !== null;
  useEffect(() => {
    if (!active || !listen) return;
    return listen((relay: LiveRelay) => {
      if (relay.type === "key" && relay.key === "Escape") cancelRef.current();
    });
  }, [active, listen]);
  useShortcut("escape", cancel, active);

  return {
    placing,
    /** The crosshair layer stays: while placing, and the frame after (`ending`). */
    keepsLayer: placing !== null || ending !== null,
    start,
    cancel,
    place,
    /** The pin left the stage (another page, deleted, filtered out): placing ends, said nowhere. */
    release: () => void end(false),
  };
}

export type PlaceAgain = ReturnType<typeof usePlaceAgain>;
