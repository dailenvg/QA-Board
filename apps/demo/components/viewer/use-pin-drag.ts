"use client";

import { animate, useMotionValue, useReducedMotion } from "motion/react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { spring } from "@/lib/motion";
import { dragPlace, glideFrom, pastThreshold } from "./pin-drag";
import type { PinPoint } from "./types";

/** What a drag of a movable pin tells the viewer (D46, U12). */
export interface PinDragHandlers {
  /** Past the threshold: the pin lifts (its popover closes, the other pins dim). */
  onLift: () => void;
  /** Let go on the surface, at `to` (percentages of it). */
  onDrop: (to: PinPoint) => void;
  /** Escape, a pinch, or a pointer the browser cancelled: the pin is back where it was. */
  onCancel: () => void;
}

interface Grab {
  pointerId: number;
  /** Where the press started, in client px. */
  origin: PinPoint;
  /** The surface's box when the press started: the pins' layer is as big as it. */
  box: DOMRect;
  lifted: boolean;
  /** Where the pin lands if it's let go now. */
  to: PinPoint;
  /** Aborted once it's let go: stops the wait for a second finger. */
  over: AbortController;
}

/** Space is held over the stage (`useSpacePan`): a press there moves around, never a pin. */
function spacePanning(node: Element): boolean {
  const pan = node.closest("[data-pan]")?.getAttribute("data-pan");
  return pan === "armed" || pan === "dragging";
}

/**
 * A pin's offset from its place, as motion values (transform only, so a drag never re-renders
 * the pin per frame), and the pointer handlers that drag it (D46, U12): a mouse or a pen, never
 * touch; past a 4px threshold it lifts and follows the pointer, kept on the surface, and a drop
 * says where. Escape, a cancelled pointer or two touches at once (a finger joining the pen to
 * pinch, `usePinchZoom`) springs it back (`spring.soft`), then says so. The click a drag ends
 * with is swallowed, so the popover doesn't open.
 *
 * Whenever the pin's place (`at`) changes, the offset first puts it back where it showed, then
 * glides to zero (U14): Undo, a rollback, another member's move, a guest's refresh, a step in
 * move mode. A drop lands exactly where the drag showed it, so it doesn't glide at all. This
 * stands in for `layout="position"`, whose measurements leave transforms out: after a drop it
 * would glide from the drag's start instead. Reduced motion: no spring back and no glide.
 */
export function usePinDrag(at: PinPoint, drag: PinDragHandlers | undefined) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const ref = useRef<HTMLButtonElement>(null);
  const grab = useRef<Grab | null>(null);
  const swallowClick = useRef(false);
  const shown = useRef(at);
  const handlers = useRef(drag);
  const [lifted, setLifted] = useState(false);

  useEffect(() => {
    handlers.current = drag;
  });

  /** Moves the offset to `to` px: springs there, or jumps under reduced motion. */
  const settle = (to: PinPoint) => {
    if (reduce) {
      x.jump(to.x);
      y.jump(to.y);
      return Promise.resolve();
    }
    return Promise.all([animate(x, to.x, spring.soft), animate(y, to.y, spring.soft)]);
  };

  const { x: atX, y: atY } = at;
  useLayoutEffect(() => {
    const from = shown.current;
    shown.current = { x: atX, y: atY };
    if (from.x === atX && from.y === atY) return;
    const box = ref.current?.parentElement?.getBoundingClientRect();
    if (!box || reduce) {
      x.jump(0);
      y.jump(0);
      return;
    }
    const back = glideFrom(from, { x: atX, y: atY }, box);
    x.jump(x.get() + back.x);
    y.jump(y.get() + back.y);
    animate(x, 0, spring.soft);
    animate(y, 0, spring.soft);
  }, [atX, atY, reduce, x, y]);

  const release = () => {
    grab.current?.over.abort();
    grab.current = null;
  };
  useEffect(() => () => grab.current?.over.abort(), []);

  const cancel = () => {
    release();
    setLifted(false);
    void settle({ x: 0, y: 0 }).then(() => handlers.current?.onCancel());
  };

  useEffect(() => {
    if (!lifted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Ahead of the viewer's own Escape (leave Comment mode) and any popover's.
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    swallowClick.current = false;
    if (!handlers.current || event.pointerType === "touch" || event.button !== 0) return;
    if (event.nativeEvent.defaultPrevented || spacePanning(event.currentTarget)) return;
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    x.stop();
    y.stop();
    x.jump(0);
    y.jump(0);
    event.currentTarget.setPointerCapture(event.pointerId);
    release();
    const over = new AbortController();
    const onTouchStart = ({ touches }: TouchEvent) => {
      if (touches.length < 2) return;
      if (grab.current?.lifted) cancel();
      else release();
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true, signal: over.signal });
    grab.current = {
      pointerId: event.pointerId,
      origin: { x: event.clientX, y: event.clientY },
      box,
      lifted: false,
      to: at,
      over,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const held = grab.current;
    if (!held || event.pointerId !== held.pointerId) return;
    const travel = { x: event.clientX - held.origin.x, y: event.clientY - held.origin.y };
    if (!held.lifted) {
      if (!pastThreshold(travel)) return;
      held.lifted = true;
      setLifted(true);
      handlers.current?.onLift();
    }
    const place = dragPlace(at, travel, held.box);
    held.to = place.point;
    x.set(place.offset.x);
    y.set(place.offset.y);
  };

  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const held = grab.current;
    if (!held || event.pointerId !== held.pointerId) return;
    release();
    if (!held.lifted) return;
    swallowClick.current = true;
    setLifted(false);
    if (held.to.x === at.x && held.to.y === at.y) {
      x.jump(0);
      y.jump(0);
      handlers.current?.onCancel();
      return;
    }
    handlers.current?.onDrop(held.to);
  };

  const onPointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    const held = grab.current;
    if (!held || event.pointerId !== held.pointerId) return;
    if (held.lifted) cancel();
    else release();
  };

  /** True (and swallowed) for the click a drag ended with. */
  const endsDrag = (event: MouseEvent) => {
    if (!swallowClick.current) return false;
    swallowClick.current = false;
    event.stopPropagation();
    return true;
  };

  return {
    ref,
    offset: { x, y },
    /** Lifted by a drag (past the threshold), until it's dropped or springs back. */
    dragged: lifted,
    endsDrag,
    handlers: drag
      ? {
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onPointerCancel,
          onLostPointerCapture: onPointerCancel,
        }
      : {},
  };
}
