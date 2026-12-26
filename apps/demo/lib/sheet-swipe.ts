import { sheetSwipe } from "./motion";

export interface SheetRelease {
  /** How far down the sheet was dragged, in px. */
  offset: number;
  /** Px a second as it was let go, positive downward. */
  velocity: number;
  /** The sheet's height, in px. */
  height: number;
}

/**
 * Whether a sheet let go there closes: flicked down, or dragged far enough. Flicked back up, it
 * stays, however far down it was.
 */
export function closesOnRelease({ offset, velocity, height }: SheetRelease): boolean {
  if (velocity <= -sheetSwipe.flick) return false;
  if (velocity >= sheetSwipe.flick && offset >= sheetSwipe.flickFrom) return true;
  return offset >= Math.min(sheetSwipe.distance, height * sheetSwipe.share);
}
