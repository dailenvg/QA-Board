import type { Browser, Page, Response } from "@playwright/test";
import type { CommentLive } from "../lib/live/comment-live";
import { SIGNED_OUT } from "./auth-fixtures";
import { skipReviewGuide } from "./squint-fixtures";
import { expect } from "./test";

/**
 * What the live-site specs share (`live-pins`, `live-comment`, `live-browse`,
 * `live-acceptance`): mints apart from the other specs', the overlay's shadow roots opened for
 * locators, the frame as it's shown, clicks in it (just after it resized, too), swipes, pins
 * placed and posted from the composer, markers checked against their elements, and a guest's
 * browser.
 */

/**
 * Mints are limited per client address (30 a minute). These specs open the live site often, so
 * their mints come from a documentation-range address of their own, as `shareWorkspaceProject`'s
 * shares do, and leave the budget of the specs after them alone: a member's and a guest's alike.
 */
export async function mintApart(page: Page) {
  const address = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
  for (const mint of ["**/api/w/*/projects/*/live", "**/api/s/*/live"]) {
    await page.route(mint, (route) =>
      route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": address } }),
    );
  }
}

/**
 * The overlay keeps its markers in a closed shadow root, which Playwright can't look into. For
 * the tests only, every shadow root opens, so locators reach them; the overlay is otherwise
 * as it ships.
 */
export async function openShadowRoots(page: Page) {
  await page.addInitScript(() => {
    const { prototype } = Element;
    const attach = Object.getOwnPropertyDescriptor(prototype, "attachShadow")?.value as (
      this: Element,
      init: ShadowRootInit,
    ) => ShadowRoot;
    prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
      return attach.call(this, { ...init, mode: "open" });
    };
  });
}

export function liveFrame(page: Page) {
  return page.frameLocator('[data-testid="live-frame"]');
}

/** A pin's marker, drawn by the overlay in the live site. */
export function marker(page: Page, id: string) {
  return liveFrame(page).locator(`[data-pin-id="${id}"]`);
}

/** Scrolls the live site's own window to `y`, in its CSS px. */
export async function scrollFrameTo(page: Page, y: number) {
  await liveFrame(page)
    .locator("html")
    .evaluate((_root, top) => window.scrollTo(0, top), y);
}

/** The frame on screen: its top-left corner and its scale. */
export function frameOnScreen(page: Page) {
  return page.getByTestId("live-frame").evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left, y: box.top, scale: box.width / (element as HTMLElement).offsetWidth };
  });
}

/** How long each try of `clickAfterResize` waits for the click to land, in ms. */
export const LANDED_MS = 3_000;

/**
 * A click in the site just after a breakpoint switch, tried again until `landed` holds (each
 * try waits 3 s for it). Test-only: Chromium resizes the site's out-of-process frame a few
 * frames after the page's own layout, and a synthetic click in between can miss it; a person's
 * click never comes that fast.
 */
export async function clickAfterResize(click: () => Promise<void>, landed: () => Promise<void>) {
  await expect(async () => {
    await click();
    await landed();
  }).toPass({ timeout: 15_000 });
}

/** The live site on the stage, its page up. Clicks go to it at once, the skeleton or not. */
export async function siteShown(page: Page) {
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
  await expect(liveFrame(page).getByRole("heading", { level: 1 })).toBeVisible();
}

/** Where `selector`'s middle is on screen, through the frame's scale. */
export async function onScreen(page: Page, selector: string) {
  const [frame, box] = await Promise.all([
    frameOnScreen(page),
    liveFrame(page)
      .locator(selector)
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }),
  ]);
  return { x: frame.x + box.x * frame.scale, y: frame.y + box.y * frame.scale };
}

/**
 * Clicks `selector` in the page where it is on screen. The browser hit-tests the scaled frame
 * itself; Playwright's own click aims without the frame's scale (live-browse.spec.ts).
 */
export async function clickInFrame(page: Page, selector: string) {
  const at = await onScreen(page, selector);
  await page.mouse.click(at.x, at.y);
}

/** A swipe's moves, how far apart they are, and how long the finger rests before it lifts, in ms. */
const SWIPE = { moves: 15, everyMs: 16, restMs: 150 };

/**
 * Swipes one finger from `from` up the screen by `distance` px, as raw touches: the browser itself
 * decides they're a scroll, and where. Not CDP's `Input.synthesizeScrollGesture`, whose touch
 * never moves in Chromium 156 on Linux (CI), so it scrolls nothing there, on any page. The finger
 * rests before it lifts, so the page stops with it rather than gliding on under the next tap.
 */
export async function swipeUp(page: Page, from: { x: number; y: number }, distance: number) {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", y: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: from.x, y }] });
  await touch("touchStart", from.y);
  for (let move = 1; move <= SWIPE.moves; move += 1) {
    await touch("touchMove", from.y - (distance * move) / SWIPE.moves);
    await page.waitForTimeout(SWIPE.everyMs);
  }
  await page.waitForTimeout(SWIPE.restMs);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

/** Places a pin on `selector`, in Comment mode: the composer opens. */
export async function placeOn(page: Page, selector: string) {
  await clickInFrame(page, selector);
  await expect(page.getByTestId("composer")).toBeVisible();
}

/** The comment the composer posts, as the server answered it. */
export function posted(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/api\/w\/[^/]+\/projects\/[^/]+\/comments$/.test(new URL(response.url()).pathname),
  );
}

/** Posts `body` from the open composer, as `author` when it asks for a name; the comment. */
export async function postFromComposer(page: Page, body: string, author = "Olga Owner") {
  const composer = page.getByTestId("composer");
  await expect(composer).toBeVisible();
  const answer = posted(page);
  // The e2e owner has no name yet: the composer asks for one.
  const name = composer.getByLabel("Your name");
  if ((await name.count()) > 0) await name.fill(author);
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(composer).toHaveCount(0);
  const response = await answer;
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string; live: CommentLive };
}

export function card(page: Page, body: string) {
  return page.getByTestId("comment-card").filter({ hasText: body });
}

/** Whether a marker's tip, its bottom-left corner, is on `selector`'s box, in the frame. */
async function tipOn(page: Page, id: string, selector: string) {
  const [tip, box] = await Promise.all([
    marker(page, id).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left, y: rect.bottom };
    }),
    liveFrame(page)
      .locator(selector)
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      }),
  ]);
  return tip.x >= box.left && tip.x <= box.right && tip.y >= box.top && tip.y <= box.bottom;
}

export async function expectMarkerOn(page: Page, id: string, selector: string) {
  await expect(marker(page, id)).toBeVisible();
  await expect.poll(() => tipOn(page, id, selector)).toBe(true);
}

/**
 * A guest in a browser of their own, on the review link `token`: How it works already seen,
 * the overlay's shadow roots opened, mints apart, and a snapshot capture that fails (the
 * guest's stage starts on the live site; the snapshot under it isn't what these test).
 */
export async function openAsGuest(browser: Browser, token: string) {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  await openShadowRoots(guest);
  await mintApart(guest);
  await guest.route("**/api/s/*/capture", (route) =>
    route.fulfill({ status: 503, json: { error: "unavailable" } }),
  );
  expect((await guest.goto(`/s/${token}`))?.status()).toBe(200);
  return { context, guest };
}
