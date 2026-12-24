import type { Page } from "@playwright/test";
import { expect } from "./test";

/**
 * What the live-site specs share (`live-pins`, `live-comment`, `live-browse`): mints apart from
 * the other specs', the overlay's shadow roots opened for locators, the frame as it's shown, and
 * clicks in it just after it resized.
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
