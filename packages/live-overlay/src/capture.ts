import { captureViewportResult } from "@pinpoint/widget/core";
import type { OverlayMessage } from "./protocol";

/**
 * `capture`: the frame's viewport as a PNG, for the comment's crop when it's
 * sent (D17, S18). The widget's capture does the work: html-to-image over
 * what's on screen, the overlay's own layers (the outline and the markers)
 * left out, a 10 s limit, scaled down to fit the size budget, and a blank
 * placeholder for any image that won't load in time or at all (a cross-origin
 * one the page serves without CORS, say). Anything that fails is `{ failed }`
 * with its reason, and the comment goes without a crop. Either way it carries
 * the request's `id`, so an answer that comes late is never taken for the
 * next comment's.
 */

const TIMEOUT_MS = 10_000;

function dataUrlBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function captureFrame(
  exclude: readonly Element[],
  id: number | undefined,
): Promise<OverlayMessage> {
  const result = await captureViewportResult({ exclude, timeoutMs: TIMEOUT_MS });
  return "dataUrl" in result
    ? { type: "capture-result", id, bytes: dataUrlBytes(result.dataUrl) }
    : { type: "capture-result", id, failed: true, reason: result.failed };
}
