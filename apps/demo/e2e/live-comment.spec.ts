import type { Page, Response } from "@playwright/test";
import type { CommentLive } from "../lib/live/comment-live";
import { LIVE_STUB_URL } from "./e2e-env";
import {
  clickAfterResize,
  frameOnScreen,
  LANDED_MS,
  liveFrame,
  marker,
  mintApart,
  openShadowRoots,
  scrollFrameTo,
} from "./live-fixtures";
import { settleWrites } from "./settle-writes";
import { hideComments, mockCapture, shareWorkspaceProject, showComments } from "./squint-fixtures";
import { expect, test } from "./test";
import { setLiveWebsites } from "./workspace-db";

/**
 * Members commenting on the live site (M5 PR 4b-2a): a pin placed in the page by pointer, tap
 * or the keyboard's crosshair, sent with a screenshot of the frame's viewport, and back on its
 * element after a scroll, a reload and a breakpoint switch. The stub's /pins page
 * (`e2e/live-site-stub.mjs`) is taller than the frame and links to /pins/two.
 */

const PROJECT = "Live comment";
const AUTHOR = "Olga Owner";

/** Opens a live-on project on the stub's `path`. */
async function openLive(page: Page, path = "/pins") {
  await mockCapture(page);
  await mintApart(page);
  await openShadowRoots(page);
  await setLiveWebsites(true);
  const { projectId } = await shareWorkspaceProject(
    page,
    PROJECT,
    undefined,
    `${LIVE_STUB_URL}${path}`,
  );
  await page.goto(`/p/${projectId}`);
  await siteShown(page);
  return projectId;
}

/** The live site on the stage, its page up. Clicks go to it at once, the skeleton or not. */
async function siteShown(page: Page) {
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
  await expect(liveFrame(page).getByRole("heading", { level: 1 })).toBeVisible();
}

/** Where `selector`'s middle is on screen, through the frame's scale. */
async function onScreen(page: Page, selector: string) {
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
async function clickInFrame(page: Page, selector: string) {
  const at = await onScreen(page, selector);
  await page.mouse.click(at.x, at.y);
}

/** Clicks the site's link to /pins/two, in Browse. */
async function toPageTwo(page: Page) {
  await clickInFrame(page, "#two");
  await expect(page.getByTestId("live-route-text")).toHaveText("/pins/two");
}

/** Places a pin on `selector`, in Comment mode: the composer opens. */
async function placeOn(page: Page, selector: string) {
  await clickInFrame(page, selector);
  await expect(page.getByTestId("composer")).toBeVisible();
}

/** `placeOn`, just after a breakpoint switch (`clickAfterResize`). */
async function placeOnAfterResize(page: Page, selector: string) {
  await clickAfterResize(
    () => clickInFrame(page, selector),
    () => expect(page.getByTestId("composer")).toBeVisible({ timeout: LANDED_MS }),
  );
}

/** The comment the composer posts, as the server answered it. */
function posted(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/api\/w\/[^/]+\/projects\/[^/]+\/comments$/.test(new URL(response.url()).pathname),
  );
}

async function postFromComposer(page: Page, body: string) {
  const composer = page.getByTestId("composer");
  await expect(composer).toBeVisible();
  const answer = posted(page);
  // The e2e owner has no name yet: the composer asks for one.
  const name = composer.getByLabel("Your name");
  if ((await name.count()) > 0) await name.fill(AUTHOR);
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(composer).toHaveCount(0);
  const response = await answer;
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string; live: CommentLive };
}

function card(page: Page, body: string) {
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

async function expectMarkerOn(page: Page, id: string, selector: string) {
  await expect(marker(page, id)).toBeVisible();
  await expect.poll(() => tipOn(page, id, selector)).toBe(true);
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "The phone taps to place: its own test below.");

  test("a click on a sub-route places a pin there, sent with its screenshot", async ({ page }) => {
    await openLive(page);
    // Browse: the link takes the site to /pins/two.
    await toPageTwo(page);
    await page.getByTestId("mode-comment").click();
    await expect(page.getByTestId("live-comment-overlay")).toBeFocused();
    await placeOn(page, "#second");
    const comment = await postFromComposer(page, "Retitle the second page.");
    expect(comment.live).toMatchObject({ route: "/pins/two", breakpoint: "desktop" });
    expect(comment.live.anchor.label).toBe('heading "Second page"');
    await showComments(page);
    await expect(card(page, "Retitle").getByTestId("comment-crop").locator("img")).toBeVisible();
    await expectMarkerOn(page, comment.id, "#second");

    // A reload opens the site on the project's page; the card takes it back to its own.
    await settleWrites(page);
    await page.reload();
    await siteShown(page);
    await card(page, "Retitle").locator("[data-card-select]").click();
    await expect(page.getByTestId("live-route-text")).toHaveText("/pins/two");
    await expectMarkerOn(page, comment.id, "#second");
  });

  test("the keyboard alone places a pin with the crosshair, which follows its element", async ({
    page,
  }) => {
    await openLive(page);
    await page.keyboard.press("c");
    const layer = page.getByTestId("live-comment-overlay");
    await expect(layer).toBeFocused();
    await expect(page.getByTestId("live-frame")).toHaveAttribute("tabindex", "-1");
    // Steps the crosshair from the middle of the frame to the trial button (Shift: 10%, else 2%).
    const want = await liveFrame(page)
      .locator("#target")
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return {
          x: ((rect.left + rect.width / 2) / window.innerWidth) * 100,
          y: ((rect.top + rect.height / 2) / window.innerHeight) * 100,
        };
      });
    for (const [delta, back, forth] of [
      [want.x - 50, "ArrowLeft", "ArrowRight"],
      [want.y - 50, "ArrowUp", "ArrowDown"],
    ] as const) {
      const key = delta < 0 ? back : forth;
      const big = Math.floor(Math.abs(delta) / 10);
      const small = Math.round((Math.abs(delta) - big * 10) / 2);
      for (let step = 0; step < big; step += 1) await page.keyboard.press(`Shift+${key}`);
      for (let step = 0; step < small; step += 1) await page.keyboard.press(key);
    }
    await expect(page.getByTestId("live-probe-readout")).toHaveText('button "Start free trial"');
    await page.keyboard.press("Enter");
    // The composer asks the e2e owner's name first, then the words, one Tab apart.
    const composer = page.getByTestId("composer");
    await expect(composer.getByLabel("Your name")).toBeFocused();
    await page.keyboard.type(AUTHOR);
    await page.keyboard.press("Tab");
    await expect(composer.getByLabel("Comment", { exact: true })).toBeFocused();
    const answer = posted(page);
    await page.keyboard.type("Make the trial button bigger.");
    await page.keyboard.press("Enter");
    const comment = (await (await answer).json()) as { id: string; live: CommentLive };
    expect(comment.live.anchor.selector).toContain("target");
    await expect(page.getByTestId("composer")).toHaveCount(0);
    await showComments(page);
    await expect(
      card(page, "trial button").getByTestId("comment-crop").locator("img"),
    ).toBeVisible();

    await expectMarkerOn(page, comment.id, "#target");
    await scrollFrameTo(page, 120);
    await expectMarkerOn(page, comment.id, "#target");
    await settleWrites(page);
    await page.reload();
    await siteShown(page);
    await expectMarkerOn(page, comment.id, "#target");
  });

  test("a pin keeps the breakpoint it was placed at", async ({ page }) => {
    await openLive(page);
    await page.getByTestId("breakpoint-tablet").click();
    await expect(page.getByTestId("live-stage")).toHaveAttribute("data-scale", "1.000");
    await page.getByTestId("mode-comment").click();
    await placeOnAfterResize(page, "#target");
    const comment = await postFromComposer(page, "Tablet trial button.");
    expect(comment.live).toMatchObject({ route: "/pins", breakpoint: "tablet" });
    expect(comment.live.viewport.width).toBe(768);
    await expectMarkerOn(page, comment.id, "#target");

    await page.getByTestId("breakpoint-desktop").click();
    await expect(marker(page, comment.id)).toHaveCount(0);
    await page.getByTestId("breakpoint-tablet").click();
    await expectMarkerOn(page, comment.id, "#target");
  });

  test("a draft on one page waits there while the site is on another", async ({ page }) => {
    await openLive(page);
    await page.getByTestId("mode-comment").click();
    await placeOn(page, "#target");
    const composer = page.getByTestId("composer");
    await composer.getByLabel("Comment", { exact: true }).fill("Kept for later.");
    await page.getByTestId("mode-browse").click();
    await toPageTwo(page);
    await expect(composer).toHaveCount(0);
    await liveFrame(page)
      .locator("html")
      .evaluate(() => history.back());
    await expect(page.getByTestId("live-route-text")).toHaveText("/pins");
    await expect(composer.getByLabel("Comment", { exact: true })).toHaveValue("Kept for later.");
  });

  test("a draft refused because live websites went off keeps focus, then moves to a snapshot pin", async ({
    page,
  }) => {
    await openLive(page);
    await page.getByTestId("mode-comment").click();
    await placeOn(page, "#target");
    const composer = page.getByTestId("composer");
    const name = composer.getByLabel("Your name");
    if ((await name.count()) > 0) await name.fill(AUTHOR);
    await composer.getByLabel("Comment", { exact: true }).fill("Kept when live went off.");
    await setLiveWebsites(false);
    // Where focus is, every frame from the send until the snapshot has been up a while.
    await page.evaluate(() => {
      const seen = new Set<string>();
      (window as unknown as { focusSeen: Set<string> }).focusSeen = seen;
      const sample = () => {
        const active = document.activeElement;
        seen.add(
          active?.closest('[data-testid="composer"]') ? "composer" : (active?.tagName ?? "none"),
        );
        requestAnimationFrame(sample);
      };
      sample();
    });
    const answer = posted(page);
    await composer.getByRole("button", { name: "Post" }).click();
    expect((await answer).status()).toBe(422);
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "snapshot");
    await expect(page.getByTestId("copy-draft-text")).toBeVisible();
    await expect(composer.getByLabel("Comment", { exact: true })).toHaveValue(
      "Kept when live went off.",
    );
    await page.waitForTimeout(500);
    // Never dropped to the page as the stage changed under it (B1).
    const seen = await page.evaluate(() => [
      ...(window as unknown as { focusSeen: Set<string> }).focusSeen,
    ]);
    expect(seen).toEqual(["composer"]);

    // A click on the snapshot places the kept words there, as a snapshot draft (CD).
    await page.getByTestId("mode-comment").click();
    await page.getByTestId("comment-overlay").click({ position: { x: 60, y: 60 } });
    await expect(page.getByTestId("copy-draft-text")).toHaveCount(0);
    await expect(composer.getByLabel("Comment", { exact: true })).toHaveValue(
      "Kept when live went off.",
    );
    await expect(composer.getByRole("button", { name: "Post" })).toBeVisible();
  });
});

test("on a phone, a tap places a pin and a swipe still scrolls the site", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Pixel 7's touch.");
  await openLive(page);
  await hideComments(page);
  await page.getByTestId("mode-comment").click();

  // A swipe scrolls the page; it places nothing.
  const middle = await onScreen(page, "#target");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.synthesizeScrollGesture", {
    x: Math.round(middle.x),
    y: Math.round(middle.y + 120),
    yDistance: -300,
    gestureSourceType: "touch",
  });
  await expect
    .poll(() =>
      liveFrame(page)
        .locator("html")
        .evaluate(() => window.scrollY),
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId("composer")).toHaveCount(0);

  await scrollFrameTo(page, 0);
  const at = await onScreen(page, "#target");
  await page.touchscreen.tap(at.x, at.y);
  const comment = await postFromComposer(page, "Bigger on phones.");
  expect(comment.live).toMatchObject({ route: "/pins", breakpoint: "mobile" });
  expect(comment.live.anchor.selector).toContain("target");
});
