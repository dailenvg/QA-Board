import type { Browser, Locator, Page } from "@playwright/test";
import type { CommentLive } from "../lib/live/comment-live";
import { asApp } from "./as-app";
import { SIGNED_OUT } from "./auth-fixtures";
import { LIVE_STUB_URL } from "./e2e-env";
import {
  frameOnScreen,
  marker,
  mintApart,
  onScreen,
  openShadowRoots,
  scrollFrameTo,
  siteShown,
} from "./live-fixtures";
import {
  createUrlProject,
  dropPin,
  hideComments,
  mockCapture,
  mockFrameCheck,
  openFolder,
  pickImages,
  samplePngFiles,
  settled,
  shareImageProject,
  shareWorkspaceProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { expect, test } from "./test";
import { fingers, swipe } from "./touch";
import { e2eWorkspaceId, setLiveWebsites } from "./workspace-db";

/*
 * Reviewing on a phone held sideways, where the design is a strip between the top bar and the
 * comments: a pin's popover and the composer open at the side of the screen away from their pin,
 * and the zoom control steps aside until they close. Every other screen keeps what it had.
 */

const TOUCH = { hasTouch: true, isMobile: true };
const PHONE = { ...TOUCH, viewport: { width: 812, height: 375 } };
const SMALL_PHONE = { width: 740, height: 360 };
/**
 * A website's top bar has room to spare here, so the live site's strip fits a pin whatever the
 * system's text: 812px across, slightly wider text wraps the bar and leaves the site about 27px.
 */
const LARGE_PHONE = { width: 932, height: 360 };
/** Where on the screen pins go, either side of its middle. */
const LEFT = 130;
const RIGHT = 560;
/** The gap a docked panel keeps from the screen's edges, in px. */
const GAP = 12;
const NO_NOTCH = { right: 0, bottom: 0, left: 0 };

type Side = "left" | "right";

const stage = (page: Page) => page.getByTestId("canvas-area");
const composerOf = (page: Page) => page.getByTestId("composer");
const popoverOf = (page: Page) => page.getByTestId("pin-popover");
const zoomControl = (page: Page) => page.getByTestId("zoom-control");
const draftPin = (page: Page) => page.getByTestId("draft-pin");
const anaPin = (page: Page) => page.getByRole("button", { name: "Comment 1 by Ana", exact: true });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

/**
 * Taps the design at `x` across the screen, low enough on the stage for the whole pin to show:
 * where a finger would, without Playwright scrolling to it first. The composer it opens.
 */
async function tapDesign(page: Page, x: number): Promise<Locator> {
  await page.getByTestId("mode-comment").click();
  await expect(page.getByTestId("comment-overlay")).toBeVisible();
  const area = await box(stage(page));
  await page.touchscreen.tap(x, area.y + area.height * 0.7);
  await expect(composerOf(page)).toBeVisible();
  return composerOf(page);
}

/** Posts `body` from the open composer, which has the person's name already. */
async function post(composer: Locator, body: string) {
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByRole("button", { name: "Post" }).click();
  await expect(composer).toHaveCount(0);
}

/** Posts `body` as Ana from the open composer: the first comment, which asks for a name. */
async function postAsAna(composer: Locator, body: string) {
  await composer.getByLabel("Your name").fill("Ana");
  await post(composer, body);
}

/** Where it is, to the px. */
const placeOf = async (locator: Locator) => Object.values(await box(locator)).map(Math.round);

/** `panel` is docked to `side`, under the top bar and clear of the screen's edges. */
async function expectDocked(page: Page, panel: Locator, side: Side, notch = NO_NOTCH) {
  await settled(panel);
  const screen = page.viewportSize()!;
  await expect
    .poll(async () => {
      const [bar, { x, y, width, height }] = [
        await box(page.getByRole("banner")),
        await box(panel),
      ];
      return {
        edge: Math.round(side === "left" ? x : screen.width - x - width),
        bottom: Math.round(screen.height - y - height),
        underBar: y >= bar.y + bar.height,
        inItsHalf: width <= screen.width / 2,
      };
    })
    .toEqual({
      edge: Math.max(GAP, notch[side]),
      bottom: Math.max(GAP, notch.bottom),
      underBar: true,
      inItsHalf: true,
    });
}

/** `pin` shows on the stage, with nothing over it. */
async function expectPinInSight(page: Page, pin: Locator) {
  await expect
    .poll(async () => {
      const [area, { x, y, width, height }] = [await box(stage(page)), await box(pin)];
      const [middleX, middleY] = [x + width / 2, y + height / 2];
      const onStage = middleY > area.y && middleY < area.y + area.height;
      const covered = await page.evaluate(
        ([left, top]) =>
          document
            .elementFromPoint(left!, top!)
            ?.closest("[data-testid='composer'], [data-testid='pin-popover'], header") != null,
        [middleX, middleY],
      );
      return { onStage, covered };
    })
    .toEqual({ onStage: true, covered: false });
}

/** An image taller than the stage, opened, so there's something to scroll. */
async function openTallImage(page: Page) {
  await openFolder(page);
  const dialog = await pickImages(page, await samplePngFiles(page, ["Tall"], { Tall: 2400 }));
  await dialog.getByTestId("create-project").click();
  await expect(zoomControl(page)).toBeVisible();
}

/** Ana's comment at `at`, its popover open. */
async function openPopover(page: Page, x: number, body = "The logo is blurry.") {
  await openTallImage(page);
  await postAsAna(await tapDesign(page, x), body);
  await hideComments(page);
  await anaPin(page).click();
  await settled(popoverOf(page));
}

/** Emulated phones have no keyboard: the visual viewport says one leaves `height` px. */
async function openKeyboard(page: Page, height: number) {
  await page.evaluate((visible) => {
    Object.defineProperty(window.visualViewport, "height", { value: visible, configurable: true });
    window.visualViewport?.dispatchEvent(new Event("resize"));
  }, height);
}

/** These set the device themselves, so one project is enough. */
function onlyIn(project: "mobile" | "chromium") {
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== project, "The same screen in every project.");
  });
}

test.describe("on a phone held sideways", () => {
  test.use(PHONE);
  onlyIn("mobile");

  for (const [name, at, side] of [
    ["left", LEFT, "right"],
    ["right", RIGHT, "left"],
  ] as const) {
    test(`a pin on the ${name} opens its composer and popover on the ${side}`, async ({ page }) => {
      await openTallImage(page);
      const composer = await tapDesign(page, at);
      await expectDocked(page, composer, side);
      await expectPinInSight(page, draftPin(page));
      await expect(zoomControl(page)).toHaveCount(0);
      await postAsAna(composer, "The logo is blurry.");
      await hideComments(page);
      await expect(zoomControl(page)).toBeVisible();

      await anaPin(page).click();
      const popover = popoverOf(page);
      await expectDocked(page, popover, side);
      await expectPinInSight(page, anaPin(page));
      await expect(popover.getByText("The logo is blurry.")).toBeInViewport({ ratio: 1 });
      await expect(zoomControl(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
      await expect(anaPin(page)).toBeFocused();
      await expect(zoomControl(page)).toBeVisible();
    });
  }

  test("it keeps clear of a notch and the home indicator", async ({ page }) => {
    const notch = { right: 59, bottom: 21, left: 59 };
    await openTallImage(page);
    await page.addStyleTag({
      content: `:root { --safe-right: ${notch.right}px; --safe-bottom: ${notch.bottom}px; --safe-left: ${notch.left}px; }`,
    });
    await expectDocked(page, await tapDesign(page, LEFT), "right", notch);
    await page.keyboard.press("Escape");
    await expect(composerOf(page)).toHaveCount(0);
    await expectDocked(page, await tapDesign(page, RIGHT), "left", notch);
  });

  test("it stays on its side while the design scrolls and zooms", async ({ page }) => {
    // A touch on the design closes a popover, on every screen; the composer stays.
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    const placed = await placeOf(composer);
    const area = await box(stage(page));
    const y = area.y + area.height / 2;
    const scrolled = () => stage(page).evaluate((node) => node.scrollTop);
    const before = await scrolled();
    await swipe(page, { x: 300, y }, -60);
    await expect.poll(scrolled).toBeGreaterThan(before + 20);
    expect(await placeOf(composer)).toEqual(placed);
    // Zoomed from its left edge, the pin goes right, past the middle of the screen.
    const hand = await fingers(page);
    await hand.set([
      { x: 40, y },
      { x: 100, y },
    ]);
    await hand.glide([
      { x: 40, y },
      { x: 460, y },
    ]);
    await hand.set([]);
    const pinX = async () => (await box(draftPin(page))).x;
    await expect.poll(pinX).toBeGreaterThan(PHONE.viewport.width / 2);
    expect(await placeOf(composer)).toEqual(placed);
  });

  test("a long comment scrolls inside it, to the reply box", async ({ page }) => {
    await openPopover(page, LEFT, "Too long to fit. ".repeat(40));
    const popover = popoverOf(page);
    await expectDocked(page, popover, "right");
    const { x, y, width, height } = await box(popover);
    const scrolled = () => stage(page).evaluate((node) => node.scrollTop);
    const before = await scrolled();
    for (let pull = 0; pull < 8; pull += 1)
      await swipe(page, { x: x + width / 2, y: y + height - 30 }, -130);
    await expect(popover.getByRole("textbox", { name: /reply/i })).toBeInViewport({ ratio: 1 });
    // Its close button came along.
    await expect(popover.getByRole("button", { name: /^Close/ })).toBeInViewport({ ratio: 1 });
    expect(await scrolled()).toBe(before);
  });

  test("scrolled, nothing of the comment shows above or beside its header", async ({ page }) => {
    await openPopover(page, LEFT, "Too long to fit. ".repeat(40));
    const popover = popoverOf(page);
    await expectDocked(page, popover, "right");
    const { x, y, width, height } = await box(popover);
    await swipe(page, { x: x + width / 2, y: y + height - 30 }, -130);
    await expect.poll(() => popover.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(40);

    // What's on top, every 2px from the panel's top edge to the header's bottom.
    const showing = await popover.evaluate((panel) => {
      const header = panel.firstElementChild!;
      const edge = panel.getBoundingClientRect();
      const points: string[] = [];
      for (let top = edge.top + 1; top < header.getBoundingClientRect().bottom; top += 2)
        for (let left = edge.left + 1; left < edge.right; left += 2) {
          const hit = document.elementFromPoint(left, top);
          if (hit && panel.contains(hit) && !header.contains(hit))
            points.push(`${Math.round(left - edge.left)},${Math.round(top - edge.top)}`);
        }
      return points;
    });
    expect(showing).toEqual([]);

    // Going back up by keyboard, what takes focus stops below the header.
    await popover.getByRole("textbox", { name: /reply/i }).focus();
    const underHeader = () =>
      popover.evaluate((panel) => {
        const [header, focused] = [panel.firstElementChild!, document.activeElement!];
        if (header.contains(focused) || !panel.contains(focused)) return null;
        return focused.getBoundingClientRect().top < header.getBoundingClientRect().bottom;
      });
    let stops = 0;
    for (let under = await underHeader(); under !== null; under = await underHeader()) {
      expect(under).toBe(false);
      stops += 1;
      await page.keyboard.press("Shift+Tab");
    }
    expect(stops).toBeGreaterThan(1);
  });

  test("with the keyboard open, the field and Post are in reach", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    await composer.getByLabel("Your name").fill("Ana");
    const field = composer.getByLabel("Comment", { exact: true });
    await field.fill("The logo is blurry.");
    const visible = 190;
    await openKeyboard(page, visible);
    const { x, width } = await box(composer);
    await expect
      .poll(async () => {
        const { y, height } = await box(composer);
        return { top: y >= 0, bottom: Math.round(y + height) };
      })
      .toEqual({ top: true, bottom: visible - GAP });
    await expect(field).toBeFocused();
    const inSight = async (target: Locator) => {
      const [panel, { y, height }] = [await box(composer), await box(target)];
      return y >= panel.y - 1 && y + height <= panel.y + panel.height + 1;
    };
    await expect.poll(() => inSight(field)).toBe(true);
    const post = composer.getByRole("button", { name: "Post" });
    for (let pull = 0; pull < 3; pull += 1)
      await swipe(page, { x: x + width / 2, y: visible - 40 }, -130);
    await expect.poll(() => inSight(post)).toBe(true);
    await post.click();
    await expect(composer).toHaveCount(0);
  });

  test("focus in the zoom control isn't lost as it steps aside", async ({ page }) => {
    // Upright, where both show; then the phone is turned.
    await page.setViewportSize({ width: 375, height: 812 });
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await page.getByTestId("zoom-in").focus();
    await page.setViewportSize(PHONE.viewport);
    await expect(zoomControl(page)).toHaveCount(0);
    await expect
      .poll(() => composer.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    // Upright again, it's back at the bottom, and so is the zoom control.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(zoomControl(page)).toBeVisible();
    await expect.poll(async () => (await box(composer)).width).toBe(375 - 2 * GAP);
  });

  test("with reduced motion it only fades", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    expect(await composer.evaluate((node) => getComputedStyle(node).transform)).toBe("none");
    await expectDocked(page, composer, "right");
    await expect(zoomControl(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(zoomControl(page)).toBeVisible();
  });

  test("a guest's composer and popover open the same way", async ({ page, browser }) => {
    const guest = await openAsGuest(browser, await shareImageProject(page, "sideways.png"));
    const composer = await tapDesign(guest, LEFT);
    await expectDocked(guest, composer, "right");
    await expectPinInSight(guest, draftPin(guest));
    await expect(zoomControl(guest)).toHaveCount(0);
    await postAsAna(composer, "From the link.");
    await hideComments(guest);
    await anaPin(guest).click();
    await expectDocked(guest, popoverOf(guest), "right");
    await expectPinInSight(guest, anaPin(guest));
    await guest.context().close();
  });

  // On the smaller phone the top bar's controls always take two rows; on the other, the width of
  // the system's text decides. The stage is about 75px tall, or up to 143px.
  for (const viewport of [PHONE.viewport, SMALL_PHONE]) {
    test(`on a website's snapshot too, ${viewport.width}px wide`, async ({ page, baseURL }) => {
      await page.setViewportSize(viewport);
      await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
      await mockCapture(page);
      await openFolder(page);
      await createUrlProject(page, `${baseURL}/sandbox`, "Sideways site");
      await page.getByTestId("mode-comment").click();
      await expect(page.getByTestId("comment-overlay")).toBeVisible();
      // The snapshot starts below its bar, which scrolls away to leave it the whole stage.
      const { x, y, width, height } = await box(stage(page));
      await swipe(page, { x: x + width / 2, y: y + height / 2 }, -120);
      await expect(page.getByTestId("snapshot-bar")).not.toBeInViewport();
      const composer = await tapDesign(page, LEFT);
      await expectDocked(page, composer, "right");
      await expectPinInSight(page, draftPin(page));
    });
  }

  for (const [from, name] of [
    ["bottom", "Comment 1 by Ana"],
    ["top", "Comment 2 by Ana"],
  ] as const) {
    test(`from the ${from} of the page, a comment chosen in the list shows its pin`, async ({
      page,
      browser,
    }) => {
      const guest = await openSnapshotAsGuest(page, browser);
      await scrollStage(guest, from);
      const pin = guest.getByRole("button", { name, exact: true });
      await expect(pin).not.toBeInViewport();
      await showComments(guest);
      const card = guest.getByTestId("comment-card").filter({ hasText: `From the ${from}.` });
      await card.locator("[data-card-select]").click();
      await hideComments(guest);
      await expect(pin).toBeInViewport({ ratio: 0.9 });
      await expectPinInSight(guest, pin);
      await guest.context().close();
    });
  }

  test("Tab to Refresh snapshot shows it whole, clear of the zoom control", async ({
    page,
    browser,
  }) => {
    const guest = await openSnapshotAsGuest(page, browser);
    const refresh = guest.getByRole("button", { name: "Refresh snapshot" });
    for (const from of ["bottom", "top"] as const) {
      await scrollStage(guest, from);
      await guest.getByRole("link", { name: /original site/ }).focus();
      await guest.keyboard.press("Tab");
      await expect(refresh).toBeFocused();
      await expect(refresh).toBeInViewport({ ratio: 0.9 });
      const [button, zoom] = [await box(refresh), await box(zoomControl(guest))];
      expect(button.x + button.width).toBeLessThanOrEqual(zoom.x);
    }
    await guest.context().close();
  });

  test("the live site's composer docks as the phone is turned", async ({ page }) => {
    const { projectId } = await shareLiveSite(page);
    // Placed upright: held sideways, the site's strip is shorter than the 200px a live comment
    // is stored with (`commentLiveSchema`), so a tap there places nothing.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/p/${projectId}`);
    await siteShown(page);
    await page.getByTestId("mode-comment").click();
    const link = await onScreen(page, "#two");
    await page.touchscreen.tap(link.x, link.y);
    const composer = composerOf(page);
    await expect(composer).toBeVisible();
    // At the top of the page, the link is below the strip the turned phone has.
    await settled(composer);
    await scrollFrameTo(page, 0);
    const linkFromTop = (await onScreen(page, "#two")).y - (await frameOnScreen(page)).y;
    await page.setViewportSize(LARGE_PHONE);
    await expectDocked(page, composer, "right");
    expect((await box(page.getByTestId("live-frame"))).height).toBeLessThan(linkFromTop);
    await expectPinInSight(page, draftPin(page));
    await postAsAna(composer, "This link is wrong.");
  });

  test("a pin on the live site opens its popover on the other side", async ({ page }) => {
    const { workspaceId, projectId } = await shareLiveSite(page);
    const live: CommentLive = {
      route: "/pins",
      anchor: { selector: "#two", xPct: 50, yPct: 50, viewportXPct: 5, viewportYPct: 10 },
      viewport: { width: 1440, height: 900 },
      breakpoint: "desktop",
    };
    const api = `/api/w/${workspaceId}/projects/${projectId}/comments`;
    const seeded = await asApp(page.request).post(api, {
      data: { id: "c-two", x: 5, y: 10, body: "This link is wrong.", author: "Ana", live },
    });
    expect(seeded.status()).toBe(201);
    // A large phone: on a smaller one the bars leave the site a strip too short for the pin.
    await page.setViewportSize({ width: 932, height: 430 });
    await page.goto(`/p/${projectId}`);
    await siteShown(page);
    await expect(marker(page, "c-two")).toBeVisible();
    const pin = await onScreen(page, '[data-pin-id="c-two"]');
    await page.touchscreen.tap(pin.x, pin.y);
    await expectDocked(page, popoverOf(page), "right");
    await expect(popoverOf(page).getByText("This link is wrong.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popoverOf(page)).toHaveCount(0);
    await expect(marker(page, "c-two")).toBeFocused();
  });
});

/** A website project with its live site on: the stub's /pins page. */
async function shareLiveSite(page: Page) {
  await mockCapture(page);
  await mintApart(page);
  await openShadowRoots(page);
  await setLiveWebsites(true);
  const url = `${LIVE_STUB_URL}/pins`;
  const { projectId } = await shareWorkspaceProject(page, "Sideways live", undefined, url);
  return { workspaceId: await e2eWorkspaceId(), projectId };
}

/**
 * A website's snapshot on a small sideways phone, where the bars leave a guest the least of it
 * (about 52px): their comments are near its top ("From the bottom.") and its end ("From the top.").
 */
async function openSnapshotAsGuest(page: Page, browser: Browser): Promise<Page> {
  await mockCapture(page);
  await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
  const { token } = await shareWorkspaceProject(page, "Sideways snapshot");
  const context = await browser.newContext({
    ...PHONE,
    storageState: SIGNED_OUT,
    // Guests' snapshots are limited per address: one of its own, as `shareWorkspaceProject`'s.
    extraHTTPHeaders: {
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
    },
  });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  await mockCapture(guest);
  await mockFrameCheck(guest, { verdict: "unknown", reason: "private-host" });
  await guest.goto(`/s/${token}`);
  // Placed upright, where there's room to.
  await guest.setViewportSize({ width: 375, height: 812 });
  await guest.getByTestId("mode-comment").click();
  const overlay = guest.getByTestId("comment-overlay");
  await expect(overlay).toBeVisible();
  const place = async (y: number) => {
    const { width, height } = await box(overlay);
    await overlay.click({ position: { x: width * 0.3, y: height * y } });
    return composerOf(guest);
  };
  await postAsAna(await place(0.1), "From the bottom.");
  await post(await place(0.92), "From the top.");
  await guest.setViewportSize(SMALL_PHONE);
  // Back later, so the comment just posted isn't selected: choosing it would only deselect it.
  await guest.reload();
  await guest.getByTestId("mode-comment").click();
  await expect(overlay).toBeVisible();
  await expect(zoomControl(guest)).toBeVisible();
  return guest;
}

/** Scrolls the stage to one end of the design. */
const scrollStage = (page: Page, to: "top" | "bottom") =>
  stage(page).evaluate((area, end) => {
    area.scrollTop = end === "top" ? 0 : area.scrollHeight;
  }, to);

/** A signed-out phone held sideways, on the link and past the review guide. */
async function openAsGuest(browser: Browser, link: string): Promise<Page> {
  const context = await browser.newContext({ ...PHONE, storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  expect((await guest.goto(link))?.status()).toBe(200);
  return guest;
}

test.describe("on an upright phone", () => {
  test.use({ ...TOUCH, viewport: { width: 375, height: 812 } });
  onlyIn("mobile");

  test("both stay at the bottom, with the zoom control there", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await settled(composer);
    const { x, y, width, height } = await box(composer);
    expect([x, width, Math.round(y + height)]).toEqual([GAP, 375 - 2 * GAP, 812 - GAP]);
    await expect(zoomControl(page)).toHaveCount(1);
  });
});

for (const [name, project, device] of [
  ["a sideways tablet", "mobile", { ...TOUCH, viewport: { width: 1180, height: 820 } }],
  [
    "a short desktop window",
    "chromium",
    { hasTouch: false, isMobile: false, viewport: { width: 900, height: 480 } },
  ],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(device);
    onlyIn(project);

    test("the composer opens beside its pin, with the zoom control there", async ({ page }) => {
      await openTallImage(page);
      const composer = await dropPin(page, { x: 90, y: 60 });
      await settled(composer);
      expect(await composer.evaluate((node) => getComputedStyle(node).position)).toBe("absolute");
      const [pin, panel] = [await box(draftPin(page)), await box(composer)];
      expect(panel.x - (pin.x + pin.width)).toBeLessThan(40);
      await expect(zoomControl(page)).toBeVisible();
    });
  });
}
