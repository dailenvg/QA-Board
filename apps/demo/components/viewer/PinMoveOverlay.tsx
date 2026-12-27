"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { pointAt, steppedPoint } from "./pin-cursor";
import { PIN_MOVE_COPY as COPY } from "./pin-move-copy";
import type { PinPoint } from "./types";

interface PinMoveOverlayProps {
  /** The pin's number as shown ("4", "T2"). */
  number: string;
  /** Where the pin shows now: its place, or the preview so far. */
  at: PinPoint;
  /** The preview is somewhere new, so there's something to save. */
  moved: boolean;
  onMove: (to: PinPoint) => void;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * Move mode's layer over the surface (U13): the pin itself is the cursor. The arrow keys move
 * it (Shift for bigger steps), as the comment canvas's crosshair moves; a click or a tap puts it
 * there, as a preview, never a save: the single-pointer way to do what a drag does (WCAG 2.5.7).
 * Enter saves once it has moved, and Escape puts it back. It takes focus as it opens.
 */
export function PinMoveOverlay({
  number,
  at,
  moved,
  onMove,
  onSave,
  onCancel,
}: PinMoveOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const helpId = useId();

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const point = pointAt(
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (point) onMove(point);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = steppedPoint(at, event.key, event.shiftKey);
    if (step) {
      event.preventDefault();
      onMove(step);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (moved) onSave();
    } else if (event.key === "Escape") {
      // Ahead of the viewer's own Escape, which would leave Comment mode.
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      onCancel();
    }
  };

  return (
    <div
      ref={ref}
      role="application"
      tabIndex={0}
      aria-label={COPY.layer(number)}
      aria-describedby={helpId}
      data-testid="pin-move-layer"
      onClick={onClick}
      onKeyDown={onKeyDown}
      className="group touch-design pointer-events-auto absolute inset-0 z-[5] cursor-crosshair focus-visible:outline-none"
    >
      <span id={helpId} className="sr-only">
        {COPY.help}
      </span>
      {/*
       * The comment canvas's ring, always on in move mode. Keyboard focus thickens it to the pins'
       * focus blue (the same in both themes, as it's over the page), so a Tab back from the move
       * bar shows where the arrow keys now go (WCAG 2.4.7).
       */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-brand/60 ring-inset group-focus-visible:ring-4 group-focus-visible:ring-pin-focus"
      />
    </div>
  );
}
