import type { Page } from "@playwright/test";

/** A swipe's moves, how far apart they are, and how long the finger rests before it lifts, in ms. */
const SWIPE = { moves: 15, everyMs: 16, restMs: 150 };

/**
 * Swipes one finger from `from` down the screen by `distance` px (up when negative), as raw
 * touches: the browser itself decides whether they're a scroll, and where. Not CDP's
 * `Input.synthesizeScrollGesture`, whose touch never moves in Chromium 156 on Linux (CI), so it
 * scrolls nothing there, on any page. The finger rests before it lifts, so the page stops with it
 * rather than gliding on under the next tap; `restMs: 0` lifts it mid-move, a flick.
 */
export async function swipe(
  page: Page,
  from: { x: number; y: number },
  distance: number,
  { moves, everyMs, restMs }: typeof SWIPE = SWIPE,
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", y: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: from.x, y }] });
  await touch("touchStart", from.y);
  for (let move = 1; move <= moves; move += 1) {
    await touch("touchMove", from.y + (distance * move) / moves);
    await page.waitForTimeout(everyMs);
  }
  await page.waitForTimeout(restMs);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

/** A quick flick: few moves, one after the other, and no rest before the finger lifts. */
export const FLICK = { moves: 3, everyMs: 0, restMs: 0 };
