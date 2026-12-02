import { useState } from "react";
import type { Comment } from "@/lib/store/types";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { SAVE_FAILED } from "@/lib/workspace-client/mutations";
import type { ToastInput } from "../ui/ToastProvider";
import { PIN_MOVE_COPY as COPY } from "./pin-move-copy";
import type { PinPoint } from "./types";
import type { PinDragHandlers } from "./use-pin-drag";

interface PinMovesOptions {
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
  /** The comment as the store has it now, read when an Undo is pressed. */
  commentOf: (id: string) => Comment | undefined;
  /**
   * A comment's pin in its surface's px as it is now (`pinInSurface`), for its crop's marker on
   * the first move (D43); null when the surface's size isn't known.
   */
  surfacePinOf: (id: string) => PinPoint | null;
}

/** How a move is said: at once, once a Retry has it, or never (an Undo, which needs no word). */
type Telling = "now" | "once-saved" | "never";

/**
 * The moves themselves (D44, W6): at once, with a toast naming the pin with Undo, which moves it
 * back the same way, quietly. The first move of a pin with a crop sends where it was, so the
 * crop's marker stays its thumbnail's centre. A refusal (the comment is gone, or the right is) is
 * rolled back and says why, without Retry; any other failure is rolled back with Retry.
 */
export function pinMoves({ backend, toast, numberOf, commentOf, surfacePinOf }: PinMovesOptions) {
  function move(comment: Comment, to: PinPoint, telling: Telling = "now") {
    const from = { x: comment.x, y: comment.y };
    if (from.x === to.x && from.y === to.y) return;
    const pin = comment.crop && !comment.crop.pin ? surfacePinOf(comment.id) : null;
    const announce = () =>
      toast({
        message: COPY.moved(numberOf(comment.id)),
        action: { label: COPY.undo, onAction: () => moveBack(comment.id, from) },
      });
    void backend.moveComment(comment.id, to, pin ?? undefined).then((result) => {
      if (result.ok) {
        if (telling === "once-saved") announce();
        return;
      }
      toast(
        result.error === SAVE_FAILED
          ? {
              tone: "error",
              message: COPY.failed,
              action: { label: COPY.retry, onAction: () => move(comment, to, "once-saved") },
            }
          : { tone: "error", message: result.error },
      );
    });
    if (telling === "now") announce();
  }

  /** Undo: back to `from`, from wherever the pin is now. */
  function moveBack(id: string, from: PinPoint) {
    const comment = commentOf(id);
    if (comment) move(comment, from, "never");
  }

  return { move };
}

/**
 * A pin lifted from the stage: dragged, or in move mode from its place (`from`) with its preview
 * (`at`), under its number as it was when the mode started (`started`, the move layer's key, so
 * each start remounts it and it takes focus).
 */
export type PinLift =
  | { kind: "drag"; id: string }
  | {
      kind: "move";
      id: string;
      number: string;
      from: PinPoint;
      at: PinPoint;
      returnTo: HTMLElement | null;
      started: number;
    };

interface PinMoveOptions extends PinMovesOptions {
  /** A pin lifts: its popover closes; move mode also brings the pin into view (U13). */
  onLift: (comment: Comment, kind: PinLift["kind"]) => void;
}

/**
 * Moving pins (U12, U13): which pin is lifted, the drag's handlers for a movable pin, and move
 * mode from More (step, Save, Cancel). A save is said by the toast only; a cancel by `note`, for
 * the viewer's live region (W6). Leaving move mode puts focus back where it started: the card's
 * More button, else the pin (a popover's More is gone by then).
 */
export function usePinMove(options: PinMoveOptions) {
  const { numberOf, commentOf, onLift } = options;
  const [lift, setLift] = useState<PinLift | null>(null);
  const [note, setNote] = useState("");
  const moves = pinMoves(options);

  /**
   * Focus back where move mode started, once the layer has gone. `ifLost`: only if focus went with
   * it, not when it's somewhere the person put it (a card on another surface, the search field).
   */
  const focusBack = (left: Extract<PinLift, { kind: "move" }>, ifLost = false) =>
    requestAnimationFrame(() => {
      if (ifLost && document.activeElement && document.activeElement !== document.body) return;
      const pin = document.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(left.id)}"]`);
      const target = left.returnTo?.isConnected ? left.returnTo : pin;
      target?.focus({ preventScroll: true });
    });

  const stays = (id: string) => setNote(COPY.stays(numberOf(id)));

  return {
    lift,
    /** The live region's line: a cancel, said once (empty again whenever a pin lifts). */
    note,
    /** A movable pin's drag (D46): lifts, drops with a move, or springs back. */
    dragOf: (comment: Comment): PinDragHandlers => ({
      onLift: () => {
        setNote("");
        setLift({ kind: "drag", id: comment.id });
        onLift(comment, "drag");
      },
      onDrop: (to) => {
        setLift(null);
        moves.move(comment, to);
      },
      onCancel: () => {
        setLift(null);
        stays(comment.id);
      },
    }),
    /**
     * "Move pin" from More: `returnTo` is where focus goes back to after. A pin already in move
     * mode (its card's More is still in reach on a wide screen) goes back first, said as a cancel
     * is; the new move's layer takes focus.
     */
    start: (comment: Comment, returnTo: HTMLElement | null) => {
      setNote(lift?.kind === "move" ? COPY.stays(numberOf(lift.id)) : "");
      const from = { x: comment.x, y: comment.y };
      const number = numberOf(comment.id);
      const started = Date.now();
      setLift({ kind: "move", id: comment.id, number, from, at: from, returnTo, started });
      onLift(comment, "move");
    },
    /** Move mode's preview goes to `at`. */
    step: (at: PinPoint) =>
      setLift((current) => (current?.kind === "move" ? { ...current, at } : current)),
    save: () => {
      if (lift?.kind !== "move") return;
      setLift(null);
      const comment = commentOf(lift.id);
      if (comment) moves.move(comment, lift.at);
      focusBack(lift);
    },
    cancel: () => {
      if (lift?.kind !== "move") return;
      setLift(null);
      stays(lift.id);
      focusBack(lift);
    },
    /**
     * The lifted pin left the stage (filtered out, another surface, deleted): it goes back, said as
     * a cancel is unless it's gone, and focus returns only if it went with the layer.
     */
    release: () => {
      if (!lift) return;
      setLift(null);
      if (commentOf(lift.id)) stays(lift.id);
      if (lift.kind === "move") focusBack(lift, true);
    },
  };
}
