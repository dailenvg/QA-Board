import type { PendingCrop, ReadyCrop } from "../viewer-backend/backend";
import { CROP_ATTEMPTS, CROP_RENDER_TIMEOUT_MS, cropBackoff, wait } from "./crop-retry";

/** A take of the screen: a crop being rendered, or null when there was nothing to read. */
export type TakeCrop = () => PendingCrop | null;

/**
 * `take`, only while the comment's own surface is still on stage. Retries
 * read the screen again, and the person may have moved to another page or
 * breakpoint meanwhile: that take is null (a failed try), so the comment
 * ends without a screenshot rather than with another surface's.
 */
export function onSurface(take: TakeCrop, stillShown: () => boolean): TakeCrop {
  return () => (stillShown() ? take() : null);
}

/** The render's picture, or null when it failed, threw, or took longer than `timeoutMs`. */
async function finish(pending: PendingCrop, timeoutMs: number): Promise<ReadyCrop | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const blob = await Promise.race([pending.blob.catch(() => null), late]);
    return blob ? { blob, rect: pending.rect } : null;
  } finally {
    clearTimeout(timer);
  }
}

/** One take, never throwing: a stage that can't be read counts as a failed try. */
function takeOnce(take: TakeCrop): PendingCrop | null {
  try {
    return take();
  } catch {
    return null;
  }
}

/** For a render that's slow by nature (a live site's copy): one limit for all its tries. */
export interface CropLimits {
  /** The longest every try and wait may take together; a try may take all that's left of it. */
  limitMs: number;
  /** Whether another try could do better than the one that just failed. */
  mayRetry: () => boolean;
}

interface PrepareOptions {
  /**
   * The send is taking longer than usual: the first try failed and another is coming, or, under
   * `limits`, it's still going after `timeoutMs`.
   */
  onRetry?: () => void;
  timeoutMs?: number;
  limits?: CropLimits;
}

/**
 * The comment's screenshot, rendered before the comment is sent: up to
 * `CROP_ATTEMPTS` takes, each read afresh from the screen, with a short
 * backoff between them. Null once every try failed, so the comment posts
 * without one (screenshot pending). Never rejects. With `limits`, they end sooner: when their
 * time is up, or another try wouldn't help.
 *
 * The first take happens synchronously, in this call, so it reads what the
 * commenter sees before posting re-renders or scrolls anything.
 */
export async function prepareCrop(
  take: TakeCrop,
  { onRetry, timeoutMs = CROP_RENDER_TIMEOUT_MS, limits }: PrepareOptions = {},
): Promise<ReadyCrop | null> {
  const end = limits ? performance.now() + limits.limitMs : Infinity;
  const slow = limits && onRetry ? setTimeout(onRetry, timeoutMs) : undefined;
  try {
    for (let attempt = 0; attempt < CROP_ATTEMPTS; attempt += 1) {
      const backoff = cropBackoff(attempt);
      if (attempt > 0 && limits && !limits.mayRetry()) return null;
      if (performance.now() + backoff >= end) return null;
      if (attempt === 1) onRetry?.();
      if (attempt > 0) await wait(backoff);
      const pending = takeOnce(take);
      const left = limits ? end - performance.now() : timeoutMs;
      const ready = pending ? await finish(pending, left) : null;
      if (ready) return ready;
    }
    return null;
  } finally {
    clearTimeout(slow);
  }
}
