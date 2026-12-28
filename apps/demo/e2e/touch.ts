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

interface Point {
  x: number;
  y: number;
}

/**
 * Fingers on the screen, as raw touches: `set` puts them at `points` (in the order they landed),
 * pressing new ones and lifting the last to land when there are fewer; `glide` moves them there
 * over a few frames; `cancel` is the system taking them all away (a call, a gesture of its own).
 */
export async function fingers(page: Page) {
  const session = await page.context().newCDPSession(page);
  let now: readonly Point[] = [];
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    touchPoints: Array<Point & { id: number }>,
  ) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const set = async (points: readonly Point[]) => {
    const before = now.map((point, id) => ({ ...point, id }));
    now = points;
    // The end of a touch names the fingers that lift; none is all of them.
    if (points.length === 0) await send("touchEnd", []);
    else if (points.length < before.length) await send("touchEnd", before.slice(points.length));
    else {
      const type = points.length > before.length ? "touchStart" : "touchMove";
      await send(
        type,
        points.map((point, id) => ({ ...point, id })),
      );
    }
  };
  const glide = async (points: readonly Point[], moves = 10) => {
    const from = now;
    for (let move = 1; move <= moves; move += 1) {
      const part = move / moves;
      await set(
        points.map((to, index) => {
          const start = from[index] ?? to;
          return { x: start.x + (to.x - start.x) * part, y: start.y + (to.y - start.y) * part };
        }),
      );
      await page.waitForTimeout(SWIPE.everyMs);
    }
  };
  const cancel = async () => {
    now = [];
    await send("touchCancel", []);
  };
  return { set, glide, cancel };
}

/** Two fingers side by side, `apart` px from each other, around `middle`. */
export function sideBySide(middle: Point, apart: number): [Point, Point] {
  return [
    { x: middle.x - apart / 2, y: middle.y },
    { x: middle.x + apart / 2, y: middle.y },
  ];
}
