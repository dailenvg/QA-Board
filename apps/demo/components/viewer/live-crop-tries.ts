import type { CropLimits } from "@/lib/crop/prepare-crop";
import { renderViewportCrop, viewportCropRect } from "@/lib/crop/viewport-crop";
import type { PendingCrop } from "@/lib/viewer-backend/backend";
import type { PinPoint } from "./types";
import { CAPTURE_WAIT_MS, type CaptureAnswer, type ScreenshotFailure } from "./use-live-comment";

interface LiveCropOptions {
  capture: () => Promise<CaptureAnswer>;
  /** The frame's viewport and the pin in it (% of it) now; null with no frame to capture. */
  read: () => { viewport: { width: number; height: number }; pin: PinPoint } | null;
}

/**
 * A live comment's screenshot tries, for one send (D17, S18). Each `take` asks the overlay for
 * the frame's viewport. They share one limit, and one that ran out of time isn't tried again:
 * the page is no lighter the second time, and its first copy may still be running.
 */
export function liveCropTries({ capture, read }: LiveCropOptions) {
  const started = performance.now();
  let failure: ScreenshotFailure = "other";

  const render = async (pin: PinPoint): Promise<Blob | null> => {
    // Until it answers, giving up on it is a timeout.
    failure = "timeout";
    const answer = await capture();
    failure = "failed" in answer ? answer.failed : "other";
    return "bytes" in answer ? renderViewportCrop(answer.bytes, pin) : null;
  };

  const take = (): PendingCrop | null => {
    const now = read();
    if (!now) return null;
    return { blob: render(now.pin), rect: viewportCropRect(now.viewport) };
  };

  const limits: CropLimits = {
    limitMs: CAPTURE_WAIT_MS,
    mayRetry: () => failure !== "timeout",
  };

  /** Says in the console why the comment goes without a screenshot. */
  const logFailure = () => {
    const elapsed = Math.round(performance.now() - started);
    console.warn(`squint live: no screenshot (${failure}) after ${elapsed} ms`);
  };

  return { take, limits, logFailure };
}
