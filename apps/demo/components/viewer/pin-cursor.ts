import type { PinPoint } from "./types";

/** How far an arrow key moves the crosshair, or a pin being moved: 2% of the surface. */
export const STEP = 2;
/** With Shift held: 10% of the surface. */
export const BIG_STEP = 10;

const clamp = (value: number) => Math.min(100, Math.max(0, value));
const round = (value: number) => Math.round(value * 100) / 100;

/** The point on the surface `box` under the pointer, as percentages of it; null for an empty box. */
export function pointAt(
  box: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number,
  clientY: number,
): PinPoint | null {
  if (box.width === 0 || box.height === 0) return null;
  return {
    x: round(clamp(((clientX - box.left) / box.width) * 100)),
    y: round(clamp(((clientY - box.top) / box.height) * 100)),
  };
}

/** `point` moved by an arrow key (`key`), kept on the surface; null for any other key. */
export function steppedPoint(point: PinPoint, key: string, big: boolean): PinPoint | null {
  const step = big ? BIG_STEP : STEP;
  const moves: Record<string, PinPoint> = {
    ArrowLeft: { x: point.x - step, y: point.y },
    ArrowRight: { x: point.x + step, y: point.y },
    ArrowUp: { x: point.x, y: point.y - step },
    ArrowDown: { x: point.x, y: point.y + step },
  };
  const moved = moves[key];
  return moved ? { x: clamp(moved.x), y: clamp(moved.y) } : null;
}

/**
 * Centre of the part of the canvas on screen, so the keyboard crosshair
 * starts where the user is looking on a tall snapshot.
 */
export function visibleCentre(node: HTMLElement): PinPoint {
  const box = node.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return { x: 50, y: 50 };
  const frame = node.closest("main")?.getBoundingClientRect();
  const top = Math.max(box.top, frame?.top ?? 0, 0);
  const bottom = Math.min(box.bottom, frame?.bottom ?? window.innerHeight, window.innerHeight);
  const left = Math.max(box.left, frame?.left ?? 0, 0);
  const right = Math.min(box.right, frame?.right ?? window.innerWidth, window.innerWidth);
  if (bottom <= top || right <= left) return { x: 50, y: 50 };
  return {
    x: round(clamp((((left + right) / 2 - box.left) / box.width) * 100)),
    y: round(clamp((((top + bottom) / 2 - box.top) / box.height) * 100)),
  };
}
