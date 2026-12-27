"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from "react";
import { lastInputWasKeyboard } from "@/lib/last-input";
import { pointAt, steppedPoint, visibleCentre } from "./pin-cursor";
import { spacePressStep, type SpacePress, type SpacePressEvent } from "./space-place";
import type { PinPoint } from "./types";

interface CommentOverlayProps {
  onPlace: (point: PinPoint) => void;
  onExit: () => void;
  /** Lets the viewer return focus here after the composer closes. */
  ref?: Ref<HTMLDivElement>;
}

/**
 * Space pressed on the canvas: `press(event)` steps it (`spacePressStep`) and says whether to
 * place the pin. A pointer going down anywhere while Space is held (a Space-drag) cancels it.
 */
function useSpacePress(): (event: SpacePressEvent) => boolean {
  const state = useRef<SpacePress>("up");
  const step = (event: SpacePressEvent) => {
    const { next, place } = spacePressStep(state.current, event);
    state.current = next;
    return place;
  };
  useEffect(() => {
    const onPointerDown = () => {
      state.current = spacePressStep(state.current, "pointerdown").next;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);
  return step;
}

/**
 * Transparent click catcher over the preview in comment mode. Keyboard users
 * focus it, move a crosshair with the arrow keys and press Enter to drop a pin,
 * or Space, which drops it as the key comes up: held, Space and a drag move
 * around a zoomed surface instead.
 */
export function CommentOverlay({ onPlace, onExit, ref }: CommentOverlayProps) {
  const [cursor, setCursor] = useState<PinPoint | null>(null);
  // The crosshair is for keyboard use. It stays hidden when focus comes back from a click or a mouse-driven post.
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const helpId = useId();
  const spacePress = useSpacePress();

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const point = pointAt(
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (point) onPlace(point);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    setKeyboardFocus(true);
    const current = cursor ?? visibleCentre(event.currentTarget);
    const move = steppedPoint(current, event.key, event.shiftKey);
    if (move) {
      event.preventDefault();
      setCursor(move);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onPlace(current);
    } else if (event.key === " ") {
      event.preventDefault();
      spacePress("keydown");
    } else if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  };

  return (
    <div
      ref={ref}
      role="application"
      tabIndex={0}
      aria-label="Comment canvas"
      aria-describedby={helpId}
      data-testid="comment-overlay"
      onClick={onClick}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key !== " " || !spacePress("keyup")) return;
        onPlace(cursor ?? visibleCentre(event.currentTarget));
      }}
      onFocus={(event) => {
        const node = event.currentTarget;
        setCursor((value) => value ?? visibleCentre(node));
        setKeyboardFocus(lastInputWasKeyboard());
      }}
      onBlur={() => {
        spacePress("blur");
        setCursor(null);
        setKeyboardFocus(false);
      }}
      className="touch-design absolute inset-0 z-[5] cursor-crosshair focus-visible:outline-none"
    >
      <span id={helpId} className="sr-only">
        Click or tap anywhere to add a comment. With a keyboard, use the arrow keys to move the
        crosshair (hold Shift for bigger steps), press Enter to place a pin, and press Escape to
        leave Comment mode. Press + to zoom in, - to zoom out, 0 to fit the width, and 1 for 100%.
        When zoomed in, hold Space and drag to move around.
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-brand/60 ring-inset"
      />
      {cursor && keyboardFocus ? (
        <span
          aria-hidden="true"
          data-testid="crosshair"
          style={{ left: `${cursor.x}%`, top: `${cursor.y}%` }}
          // The white halo keeps the crosshair visible on dark and cobalt content too.
          className="pointer-events-none absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-pin-focus bg-brand-soft ring-2 ring-pin-halo"
        >
          <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-pin-focus ring-2 ring-pin-halo" />
        </span>
      ) : null}
    </div>
  );
}
