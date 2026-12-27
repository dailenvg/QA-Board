import {
  animate,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type PanInfo,
} from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { instant, sheetSwipe, spring } from "@/lib/motion";
import { closesOnRelease } from "@/lib/sheet-swipe";

/**
 * Marks what a sheet can be swiped down by: its grabber and its title, never its content, fields
 * or buttons. The class stops the browser from scrolling or selecting there instead.
 */
export const SHEET_HANDLE = { "data-sheet-handle": "" } as const;
export const SHEET_HANDLE_CLASS = "app:touch-none app:select-none";

/**
 * Swiping a bottom sheet down to close it, for the layer of an `AnimatePresence`. `swipe` goes on
 * the element around the sheet, which moves with the finger; the sheet's own entrance and exit
 * play inside it, so the two never share a transform. `dim` fades the scrim along with it.
 */
export function useSheetSwipe(enabled: boolean, onClose: () => void) {
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);
  const height = useMotionValue(1);
  const dim = useTransform(() => 1 - Math.min(1, y.get() / height.get()));
  /** The swipe under way: where the sheet was as it started, and its last move's time. */
  const grab = useRef<{ from: number; movedAt: number } | null>(null);

  const presentRef = useRef(present);
  useLayoutEffect(() => {
    presentRef.current = present;
    // Opened again while it was still leaving: back in place.
    if (present) y.jump(0);
  }, [present, y]);

  const settle = () => {
    animate(y, 0, reduce ? instant : spring.settle);
  };

  const onPanSessionStart = (event: PointerEvent) => {
    const { target } = event;
    const held = target instanceof Element && target.closest("[data-sheet-handle]") !== null;
    grab.current = enabled && held ? { from: y.get(), movedAt: event.timeStamp } : null;
    if (grab.current && ref.current) height.set(ref.current.offsetHeight || 1);
  };

  const onPan = (event: PointerEvent, { offset }: PanInfo) => {
    if (!grab.current) return;
    grab.current.movedAt = event.timeStamp;
    y.set(Math.max(0, grab.current.from + offset.y));
  };

  const onPanEnd = (event: PointerEvent, { velocity }: PanInfo) => {
    if (!grab.current) return;
    const rested = event.timeStamp - grab.current.movedAt > sheetSwipe.rest;
    grab.current = null;
    const closes =
      enabled &&
      event.type !== "pointercancel" &&
      closesOnRelease({
        offset: y.get(),
        velocity: rested ? 0 : velocity.y,
        height: height.get(),
      });
    // At once, to see whether it did close: its owner may keep it open.
    if (closes) flushSync(onClose);
    if (presentRef.current) settle();
  };

  return { present, dim, swipe: { ref, style: { y }, onPanSessionStart, onPan, onPanEnd } };
}
