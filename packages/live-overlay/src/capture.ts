import { captureViewport } from "@pinpoint/widget/core";
import type { OverlayMessage } from "./protocol";

/**
 * `capture`: the frame's viewport as a PNG, for the comment's crop when it's
 * sent (D17, S18). The widget's capture does the work: html-to-image, the
 * overlay's own layers (the outline and the markers) left out, a 10 s limit,
 * scaled down to fit the size budget, and a blank placeholder for any image
 * that won't load (a cross-origin one the page serves without CORS, say).
 * Anything that fails, a canvas the browser taints among them, is
 * `{ failed }`, and the comment goes without a crop.
 */

const TIMEOUT_MS = 10_000;

function dataUrlBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function captureFrame(exclude: readonly Element[]): Promise<OverlayMessage> {
  const dataUrl = await captureViewport({ exclude, timeoutMs: TIMEOUT_MS });
  return dataUrl
    ? { type: "capture-result", bytes: dataUrlBytes(dataUrl) }
    : { type: "capture-result", failed: true };
}
