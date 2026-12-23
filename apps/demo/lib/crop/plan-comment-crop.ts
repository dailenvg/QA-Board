import { planCrop, type Box, type CropPlan } from "./geometry";

function box(rect: DOMRect): Box {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** The scroll container's box, clipped to the window. */
function visibleBox(container: HTMLElement): Box {
  const rect = container.getBoundingClientRect();
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(window.innerWidth, rect.right);
  const bottom = Math.min(window.innerHeight, rect.bottom);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/**
 * Reads what the commenter sees right now. Call it synchronously when the
 * comment is posted, before anything re-renders or scrolls.
 */
export function planCommentCrop(
  image: HTMLImageElement,
  container: HTMLElement,
  pin: { x: number; y: number },
): CropPlan | null {
  return planCrop({
    image: box(image.getBoundingClientRect()),
    view: visibleBox(container),
    natural: { width: image.naturalWidth, height: image.naturalHeight },
    pin,
  });
}

/** A bitmap's size in px: a capture of the live site's viewport. */
export interface BitmapSize {
  width: number;
  height: number;
}

/**
 * A live comment's crop (D17, S18): the live frame's viewport, captured when
 * the comment is sent, is all the commenter could see, so the plan takes the
 * whole bitmap and marks the pin where it is now (`pin`, % of the viewport).
 * The bitmap may be scaled down from the viewport to fit its size budget; the
 * plan is in its px either way.
 */
export function planViewportCrop(
  bitmap: BitmapSize,
  pin: { x: number; y: number },
): CropPlan | null {
  const whole = { left: 0, top: 0, width: bitmap.width, height: bitmap.height };
  return planCrop({ image: whole, view: whole, natural: bitmap, pin });
}
