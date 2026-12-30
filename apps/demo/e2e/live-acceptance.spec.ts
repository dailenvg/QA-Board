import type { Page } from "@playwright/test";
import { LIVE_STUB_URL } from "./e2e-env";
import {
  card,
  clickAfterResize,
  clickInFrame,
  expectMarkerOn,
  LANDED_MS,
  liveFrame,
  marker,
  mintApart,
  openAsGuest,
  openShadowRoots,
  placeOn,
  postFromComposer,
  scrollFrameTo,
  siteShown,
} from "./live-fixtures";
import { settleWrites } from "./settle-writes";
import { createUrlProject, mockCapture, openFolder, showComments } from "./squint-fixtures";
import { expect, test } from "./test";
import { setLiveWebsites } from "./workspace-db";

/**
 * Live websites end to end (M5 PR 7, the brief's Milestone 5 tests): a member creates a website
 * project on the stub's single-page app (`e2e/live-site-stub.mjs`, `/app`) with live websites
 * on, and the site loads through the live proxy, its relative `fetch('/api/items')` list
 * included. A client-side route to /app/pricing, a pin placed there in Comment mode, then the
 * pin on its element after a scroll, a reload and a breakpoint switch. Then a review link from
 * the Share window, opened by a guest in a browser of their own, who sees the live site and the
 * pin on the same element. One test, in order: each step starts where the last one left off.
 */

test.skip(
  ({ browserName, isMobile }) => browserName !== "chromium" || isMobile,
  "Desktop Chromium: the phone and guest variations have their own live specs.",
);

const PROJECT = "Live acceptance";
const BODY = "Make the plan button stand out.";
const PLAN = "#plan";
const PRICING = 'a[data-route][href$="/app/pricing"]';
/** How far the page is scrolled, in the frame's CSS px: the plan button stays in view. */
const SCROLL = 300;

function routeText(page: Page) {
  return page.getByTestId("live-route-text");
}

/** The top of `selector`'s box in the frame's viewport, in its CSS px. */
function topInFrame(page: Page, selector: string) {
  return liveFrame(page)
    .locator(selector)
    .evaluate((element) => element.getBoundingClientRect().top);
}

/** Follows the app's Pricing link, in Browse: a client-side route, with no page load. */
async function toPricing(page: Page) {
  const html = liveFrame(page).locator("html");
  await html.evaluate(() => {
    (window as unknown as { loadedOnce: boolean }).loadedOnce = true;
  });
  // The site has only just been shown, scaled: a click can miss it as after a resize. One more
  // once the route has changed lands on the same link: the same page, still with no load.
  await clickAfterResize(
    () => clickInFrame(page, PRICING),
    () => expect(routeText(page)).toHaveText("/app/pricing", { timeout: LANDED_MS }),
  );
  await expect(liveFrame(page).getByRole("heading", { name: "App /app/pricing" })).toBeVisible();
  expect(
    await html.evaluate(() => (window as unknown as { loadedOnce?: boolean }).loadedOnce),
  ).toBe(true);
}

/** Creates the review link in the Share window, as a member does; its token. */
async function shareFromViewer(page: Page): Promise<string> {
  // Share creation is limited per client address (10 a minute): this one comes from an address
  // of its own, as `shareImageProject`'s does.
  await page.route("**/api/shares", (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
      },
    }),
  );
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  const field = dialog.getByTestId("copy-share-link");
  await expect(field).toHaveAttribute("data-url", /\/s\/[A-Za-z0-9_-]{43}$/);
  const link = (await field.getAttribute("data-url")) ?? "";
  await expect(dialog.getByTestId("share-sync")).toHaveAttribute("data-sync", "synced");
  await page.keyboard.press("Escape");
  await page.unroute("**/api/shares");
  return link.slice(link.lastIndexOf("/") + 1);
}

test("a member pins a live site's sub-route, and the pin holds through scroll, reload, breakpoint and a guest's link", async ({
  page,
  browser,
}) => {
  test.slow();
  await mockCapture(page);
  await mintApart(page);
  await openShadowRoots(page);
  await setLiveWebsites(true);

  await test.step("the live site loads, with its fetched list", async () => {
    await openFolder(page);
    await createUrlProject(page, `${LIVE_STUB_URL}/app`, PROJECT);
    await siteShown(page);
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    await expect(liveFrame(page).locator("#items")).toHaveText("1, 2, 3");
    await expect(routeText(page)).toHaveText("/app");
  });

  await test.step("client-side routing takes it to /app/pricing", async () => {
    await toPricing(page);
  });

  const comment = await test.step("a pin placed on /app/pricing in Comment mode", async () => {
    await page.getByTestId("mode-comment").click();
    await expect(page.getByTestId("live-comment-overlay")).toBeFocused();
    await placeOn(page, PLAN);
    const posted = await postFromComposer(page, BODY);
    expect(posted.live).toMatchObject({ route: "/app/pricing", breakpoint: "desktop" });
    expect(posted.live.anchor.selector).toContain("plan");
    expect(posted.live.anchor.label).toBe('button "Choose plan"');
    await expectMarkerOn(page, posted.id, PLAN);
    return posted;
  });

  await test.step("the page scrolls, and the pin follows its element", async () => {
    const before = await topInFrame(page, PLAN);
    await scrollFrameTo(page, SCROLL);
    await expect
      .poll(async () => Math.abs(before - SCROLL - (await topInFrame(page, PLAN))))
      .toBeLessThan(1);
    await expectMarkerOn(page, comment.id, PLAN);
  });

  await test.step("after a reload, the pin is back on its element", async () => {
    await settleWrites(page);
    await page.reload();
    await siteShown(page);
    // The site opens on the project's own page; the card takes it to the comment's.
    await expect(routeText(page)).toHaveText("/app");
    await showComments(page);
    await card(page, BODY).locator("[data-card-select]").click();
    await expect(routeText(page)).toHaveText("/app/pricing");
    await expectMarkerOn(page, comment.id, PLAN);
  });

  await test.step("across a breakpoint switch, the pin stays with Desktop and its element", async () => {
    const frame = page.getByTestId("live-frame");
    const html = liveFrame(page).locator("html");
    // A flag on the frame's window: a remounted frame or a reloaded page would drop it.
    await html.evaluate(() => {
      (window as unknown as { keptAcrossResize: boolean }).keptAcrossResize = true;
    });
    await page.getByTestId("breakpoint-tablet").click();
    await expect.poll(() => frame.evaluate((element) => element.style.width)).toBe("768px");
    // Listed where it was placed (Desktop): not drawn at Tablet.
    await expect(marker(page, comment.id)).toHaveCount(0);
    await page.getByTestId("breakpoint-desktop").click();
    await expect.poll(() => frame.evaluate((element) => element.style.width)).toBe("1440px");
    await expectMarkerOn(page, comment.id, PLAN);
    // The same page throughout: resized, never reloaded.
    expect(
      await html.evaluate(
        () => (window as unknown as { keptAcrossResize?: boolean }).keptAcrossResize,
      ),
    ).toBe(true);
    await expect(routeText(page)).toHaveText("/app/pricing");
  });

  const token = await test.step("a review link from the Share window", async () => {
    await page.getByTestId("mode-browse").click();
    const made = await shareFromViewer(page);
    await expect
      .poll(async () => {
        const view = (await (await page.request.get(`/api/s/${made}`)).json()) as {
          comments: Array<{ id: string; live?: unknown }>;
        };
        return view.comments.find((linked) => linked.id === comment.id)?.live;
      })
      .toEqual(comment.live);
    return made;
  });

  await test.step("a guest sees the live site and the pin on its element", async () => {
    const { context, guest } = await openAsGuest(browser, token);
    try {
      await siteShown(guest);
      await expect(liveFrame(guest).locator("#items")).toHaveText("1, 2, 3");
      await expect(routeText(guest)).toHaveText("/app");
      await toPricing(guest);
      await expectMarkerOn(guest, comment.id, PLAN);
      await showComments(guest);
      await expect(card(guest, BODY)).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
