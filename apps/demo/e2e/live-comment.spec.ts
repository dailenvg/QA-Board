import type { Page, Response } from "@playwright/test";
import type { CommentLive } from "../lib/live/comment-live";
import { BREAKPOINT_WIDTH, type Breakpoint } from "../lib/store/breakpoints";
import { asApp } from "./as-app";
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
import { toast } from "./toast";
import { e2eWorkspaceId, setLiveWebsites } from "./workspace-db";

/**
 * Members commenting on the live site (M5 PR 4b-2): a pin placed in the page by pointer, tap
 * or the keyboard's crosshair, sent with a screenshot of the frame's viewport, and back on its
 * element after a scroll, a reload and a breakpoint switch; a pin whose element went, placed
 * again (W47b); a `?comment=` link to a comment on another page (S12). The stub's /pins page
 * (`e2e/live-site-stub.mjs`) is taller than the frame, links to /pins/two, and its button can
 * be removed (`window.stubPins`).
 */

const PROJECT = "Live comment";
const AUTHOR = "Olga Owner";

/** A comment already on the live site, posted through the API before the viewer opens. */
interface Seed {
  id: string;
  body: string;
  selector: string;
  route?: string;
  /** Where it's listed: a phone opens the live site at Mobile (S13). */
  breakpoint?: Breakpoint;
}

/**
 * Opens a live-on project on the stub's `path`, with `seeds` placed on the live site, at
 * `query` (a `?comment=` link).
 */
async function openLive(page: Page, path = "/pins", seeds: readonly Seed[] = [], query = "") {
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
  const api = `/api/w/${await e2eWorkspaceId()}/projects/${projectId}/comments`;
  for (const seed of seeds) {
    const live: CommentLive = {
      route: seed.route ?? "/pins",
      anchor: {
        selector: seed.selector,
        xPct: 10,
        yPct: 50,
        viewportXPct: 10,
        viewportYPct: 30,
        label: 'button "Start free trial"',
      },
      viewport: { width: BREAKPOINT_WIDTH[seed.breakpoint ?? "desktop"], height: 900 },
      breakpoint: seed.breakpoint ?? "desktop",
    };
    const posted = await asApp(page.request).post(api, {
      data: { id: seed.id, x: 10, y: 30, body: seed.body, author: AUTHOR, live },
    });
    expect(posted.status()).toBe(201);
  }
  await page.goto(`/p/${projectId}${query}`);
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
    await steerTo(page, "#target");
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

/** One of the stub's toggles for its button (`window.stubPins`), run in the frame. */
async function stubPins(page: Page, action: "remove" | "restore") {
  await liveFrame(page)
    .locator("html")
    .evaluate((_root, name) => {
      (window as unknown as { stubPins: Record<string, () => void> }).stubPins[name]?.();
    }, action);
}

/** Steps the crosshair from the middle of the frame onto `selector` (Shift: 10%, else 2%). */
async function steerTo(page: Page, selector: string) {
  const want = await liveFrame(page)
    .locator(selector)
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
}

/** The PATCH that places a pin again, as the server answered it. */
function placedAgain(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/comments\/c-target$/.test(new URL(response.url()).pathname),
  );
}

const TARGET: Seed = { id: "c-target", body: "Make the trial button bigger.", selector: "#target" };

/**
 * The seeded pin with its element removed, selected: its ghost's popover says why, with Place
 * again. `tap`: on a phone, the ghost is tapped, with the comments sheet out of the way.
 */
async function missingPinOpen(page: Page, tap = false) {
  await openLive(page, "/pins", [{ ...TARGET, breakpoint: tap ? "mobile" : "desktop" }]);
  await expect(marker(page, "c-target")).toBeVisible();
  await stubPins(page, "remove");
  await showComments(page);
  const chip = card(page, "trial button").getByTestId("placement-chip");
  await expect(chip).toHaveText("Element not found");
  await card(page, "trial button").locator("[data-card-select]").click();
  await expect(marker(page, "c-target")).toHaveAttribute("data-look", "ghost");
  if (tap) await hideComments(page);
  const ghost = await onScreen(page, '[data-pin-id="c-target"]');
  if (tap) await page.touchscreen.tap(ghost.x, ghost.y);
  else await page.mouse.click(ghost.x, ghost.y);
  await expect(page.getByTestId("missing-note")).toBeVisible();
  return page.getByRole("button", { name: "Place again" });
}

test.describe("placing a pin again (W47b)", () => {
  test.skip(({ isMobile }) => isMobile, "The phone taps: its own test below.");

  test("a pin whose element went is placed again by pointer, and follows its new element", async ({
    page,
  }) => {
    const button = await missingPinOpen(page);
    await button.click();
    const line = "Click where this comment belongs, or press Escape to cancel.";
    await expect(page.getByTestId("place-again-status")).toHaveText(line);
    await expect(page.getByTestId("place-again-bar")).toContainText(line);
    await expect(page.getByTestId("pin-popover")).toHaveCount(0);
    const answer = placedAgain(page);
    await clickInFrame(page, "#tablet-only");
    const response = await answer;
    expect(response.status()).toBe(200);
    const comment = (await response.json()) as { live: CommentLive; body: string };
    expect(comment.body).toBe("Make the trial button bigger.");
    expect(comment.live.anchor.selector).toContain("tablet-only");
    await expect(toast(page, "Pin 1 placed again")).toBeVisible();
    await expect(page.getByTestId("place-again-status")).toHaveText("");
    await expect(page.getByTestId("place-again-bar")).toHaveCount(0);
    await expect(marker(page, "c-target")).not.toHaveAttribute("data-look", "ghost");
    await expectMarkerOn(page, "c-target", "#tablet-only");
    await expect(card(page, "trial button").getByTestId("placement-chip")).toHaveCount(0);

    // Back on its new element after a reload.
    await settleWrites(page);
    await page.reload();
    await siteShown(page);
    await expectMarkerOn(page, "c-target", "#tablet-only");
  });

  test("the keyboard starts placing with the crosshair, and Escape gives focus back", async ({
    page,
  }) => {
    const button = await missingPinOpen(page);
    await button.focus();
    await page.keyboard.press("Enter");
    const layer = page.getByTestId("live-comment-overlay");
    await expect(layer).toBeFocused();
    await expect(page.getByTestId("crosshair")).toBeVisible();
    await expect(page.getByTestId("live-frame")).toHaveAttribute("tabindex", "-1");
    // W45 says Escape leaves Comment mode: not while placing again, where it cancels.
    await expect(layer).not.toHaveAttribute("aria-describedby", /.+/);
    await expect(layer).not.toContainText("Escape leaves Comment mode");
    // Every element focus lands on after Escape, to check it goes straight back to Place again.
    await page.evaluate(() => {
      const landed: string[] = [];
      (window as unknown as { landed: string[] }).landed = landed;
      document.addEventListener("focusin", (event) => {
        const target = event.target as HTMLElement;
        landed.push(target.closest('[data-testid="stage-bar"]') ? "stage-bar" : target.tagName);
      });
    });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("place-again-status")).toHaveText("");
    await expect(layer).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Place again" })).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as { landed: string[] }).landed)).toEqual([
      "BUTTON",
    ]);
    await expect(marker(page, "c-target")).toHaveAttribute("data-look", "ghost");
  });

  test("the keyboard places it again with the crosshair, and focus ends on its popover", async ({
    page,
  }) => {
    const button = await missingPinOpen(page);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("live-comment-overlay")).toBeFocused();
    await steerTo(page, "#tablet-only");
    await expect(page.getByTestId("live-probe-readout")).not.toHaveText("");
    const answer = placedAgain(page);
    await page.keyboard.press("Enter");
    const placed = (await (await answer).json()) as { live: CommentLive };
    expect(placed.live.anchor.selector).toContain("tablet-only");
    await expect(toast(page, "Pin 1 placed again")).toBeVisible();
    await expect(page.getByTestId("live-comment-overlay")).toHaveCount(0);
    await expectMarkerOn(page, "c-target", "#tablet-only");
    await expect(page.getByTestId("pin-popover")).toBeFocused();
  });
});

test.describe("a ?comment= link to a live comment (S12)", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop is enough: the link works the same.");

  test("takes the site to the comment's page, then opens its pin", async ({ page }) => {
    await openLive(
      page,
      "/pins",
      [
        {
          id: "c-second",
          body: "Retitle the second page.",
          selector: "#second",
          route: "/pins/two",
        },
      ],
      "?comment=c-second",
    );
    await expect(page.getByTestId("live-route-text")).toHaveText("/pins/two");
    await expect(marker(page, "c-second")).toBeVisible();
    await expect(page.getByTestId("pin-popover")).toContainText("Retitle the second page.");
    await expect(page.getByTestId("link-opening-status")).toHaveText("");
    await expect(page).not.toHaveURL(/comment=/);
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

test("on a phone, a tap places a missing pin again", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Pixel 7's touch.");
  const button = await missingPinOpen(page, true);
  await button.tap();
  const bar = page.getByTestId("place-again-bar");
  await expect(bar).toBeVisible();
  // A phone has no Escape: the bar's Cancel stops, and focus goes back to Place again.
  await bar.getByRole("button", { name: "Cancel" }).tap();
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("place-again-status")).toHaveText("");
  await expect(button).toBeFocused();
  await button.tap();
  await expect(bar).toBeVisible();
  const answer = placedAgain(page);
  // The heading: the stage is short on a phone, and the bar covers its bottom.
  const at = await onScreen(page, "h1");
  await page.touchscreen.tap(at.x, at.y);
  expect((await answer).status()).toBe(200);
  await expect(toast(page, "Pin 1 placed again")).toBeVisible();
  await expect(marker(page, "c-target")).not.toHaveAttribute("data-look", "ghost");
});
