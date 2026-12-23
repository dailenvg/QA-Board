import { imageDimensions } from "../account/image-check";
import { sniffImageType } from "../share/sniff";
import type { Rect } from "../store/types";
import { planViewportCrop } from "./plan-comment-crop";
import { renderCrop } from "./render-crop";

/**
 * The largest capture side decoded, in px. The overlay captures the frame's viewport at 1x,
 * scaled down to its budget, so a real one is never near it: a header claiming more is a
 * decompression bomb from the page, never decoded.
 */
export const MAX_CAPTURE_SIDE = 4096;

/**
 * Where a live comment's crop sits, in the viewport's CSS px: all of it, as
 * `planViewportCrop` takes the whole capture.
 */
export function viewportCropRect(viewport: { width: number; height: number }): Rect {
  return { x: 0, y: 0, width: Math.round(viewport.width), height: Math.round(viewport.height) };
}

/**
 * A live comment's crop from the overlay's capture of the frame's viewport, with the pin marked
 * at `pin` (% of the viewport). The bytes come from the client's page, which can post anything:
 * only a PNG, by its first bytes, whose header gives a size up to `MAX_CAPTURE_SIDE` a side, is
 * ever decoded. Null otherwise, or when it doesn't decode: the comment posts without one.
 */
export async function renderViewportCrop(
  bytes: Uint8Array,
  pin: { x: number; y: number },
): Promise<Blob | null> {
  if (sniffImageType(bytes) !== "image/png") return null;
  const size = imageDimensions(bytes, "image/png");
  if (!size || size.width > MAX_CAPTURE_SIDE || size.height > MAX_CAPTURE_SIDE) return null;
  const bitmap = await createImageBitmap(
    new Blob([bytes as BlobPart], { type: "image/png" }),
  ).catch(() => null);
  if (!bitmap) return null;
  try {
    const plan = planViewportCrop(bitmap, pin);
    return plan ? await renderCrop(bitmap, plan) : null;
  } finally {
    bitmap.close();
  }
}
