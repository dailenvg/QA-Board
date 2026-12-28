import type { Browser, Locator, Page } from "@playwright/test";
import { SIGNED_OUT } from "./auth-fixtures";
import { samplePdf } from "./pdf-fixture";
import {
  createUrlProject,
  dropPin,
  hideComments,
  mockCapture,
  mockFrameCheck,
  newProjectButton,
  openFolder,
  pickImages,
  postComment,
  samplePngFiles,
  settled,
  shareImageProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { expect, test } from "./test";
import { fingers, sideBySide, swipe } from "./touch";

/*
 * Two fingers on the design zoom it, on a phone: an image, a PDF page and a website's snapshot,
 * for a member and a guest; and what's open beside a pin keeps to it on a tablet. What's read over
 * it (a pin's popover, the composer) and the rest of the page still zoom with the browser.
 */

const PHONE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
/** On the stage, clear of its bars and the comments sheet. */
const MIDDLE = { x: 180, y: 380 };

type Point = typeof MIDDLE;

/** Taller than the stage at Fit, so there's something to scroll. */
const IMAGE = { width: 1200, height: 2400 };

const stage = (page: Page) => page.getByTestId("canvas-area");
const canvas = (page: Page) => stage(page).getByTestId("canvas").filter({ visible: true });
const level = (page: Page) => page.getByTestId("zoom-level");
const status = (page: Page) => page.getByTestId("zoom-status");
const anaPin = (page: Page) => page.getByRole("button", { name: "Comment 1 by Ana", exact: true });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

const widthOf = async (locator: Locator) => (await box(locator)).width;

/** Where `point` falls on the surface, in px of the surface at Fit (`fitWidth`). */
async function spotAt(page: Page, point: Point, fitWidth: number): Promise<Point> {
  const { x, y, width } = await box(canvas(page));
  const scale = width / fitWidth;
  return { x: (point.x - x) / scale, y: (point.y - y) / scale };
}

/** `spot` is under `point`, to a px or so at Fit's size. */
async function expectUnder(page: Page, spot: Point, point: Point, fitWidth: number) {
  await expect
    .poll(async () => {
      const now = await spotAt(page, point, fitWidth);
      return Math.max(Math.abs(now.x - spot.x), Math.abs(now.y - spot.y));
    })
    .toBeLessThan(1.5);
}

/** How far the page itself is zoomed. */
const pageScale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);

/** Two fingers move this far apart before they zoom, in px (`PINCH_SLOP` in stage-zoom.ts). */
const SLOP = 16;

/** How far apart fingers that landed `from` px apart are once they've zoomed `times` as large. */
const spread = (from: number, times: number) => (from + SLOP) * times;

/** Pinches from `from` to `to` px apart around `middle`, then lifts both fingers. */
async function pinch(page: Page, from: number, to: number, middle = MIDDLE): Promise<void> {
  const hand = await fingers(page);
  await hand.set(sideBySide(middle, from));
  await hand.glide(sideBySide(middle, to));
  await hand.set([]);
}

/** An image project of `IMAGE`, opened; its width at Fit. */
async function openTallImage(page: Page): Promise<number> {
  await openFolder(page);
  const dialog = await pickImages(
    page,
    await samplePngFiles(page, ["Tall"], { Tall: IMAGE.height }),
  );
  await dialog.getByTestId("create-project").click();
  return ready(page);
}

/** Two such images as the pages of one project, opened on the first; their width at Fit. */
async function openTwoPages(page: Page): Promise<number> {
  await openFolder(page);
  const heights = { One: IMAGE.height, Two: IMAGE.height };
  const dialog = await pickImages(page, await samplePngFiles(page, ["One", "Two"], heights));
  await dialog.getByTestId("grouping-combine").click();
  await dialog.getByTestId("create-project").click();
  return ready(page);
}

/** The surface is on stage at Fit; its width there. */
async function ready(page: Page): Promise<number> {
  await expect(level(page)).toHaveText("Fit");
  await settled(canvas(page));
  return widthOf(canvas(page));
}

test.describe("on a phone", () => {
  test.use(PHONE);
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
  });

  test("two fingers zoom around the point between them, and move the design", async ({ page }) => {
    const fitWidth = await openTallImage(page);
    const spot = await spotAt(page, MIDDLE, fitWidth);
    const hand = await fingers(page);
    await hand.set(sideBySide(MIDDLE, 60));
    await hand.glide(sideBySide(MIDDLE, spread(60, 3)));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 3, 0);
    await expectUnder(page, spot, MIDDLE, fitWidth);
    // Not said until the fingers are off.
    await expect(status(page)).toHaveText("");
    // Both moved, as far apart as they were: the design goes with them.
    const moved = { x: MIDDLE.x + 60, y: MIDDLE.y - 90 };
    await hand.glide(sideBySide(moved, spread(60, 3)));
    await expectUnder(page, spot, moved, fitWidth);
    await hand.set([]);
    const percent = Math.round(((fitWidth * 3) / IMAGE.width) * 100);
    await expect(level(page)).toHaveText(`${percent}%`);
    await expect(status(page)).toHaveText(`Zoom ${percent}%`);
    await expectUnder(page, spot, moved, fitWidth);
    expect(await pageScale(page)).toBe(1);
  });

  test("a pinch stops at 400%, and at Fit, which it then is", async ({ page }) => {
    const fitWidth = await openTallImage(page);
    for (let time = 0; time < 3; time += 1) await pinch(page, 40, 260);
    await expect(level(page)).toHaveText("400%");
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(IMAGE.width * 4, 0);
    await expect(page.getByTestId("zoom-in")).toHaveAttribute("aria-disabled", "true");
    for (let time = 0; time < 3; time += 1) await pinch(page, 260, 30);
    await expect(level(page)).toHaveText("Fit");
    await expect(status(page)).toHaveText(/^Fit width, \d+%$/);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth, 0);
    // Fit itself, not its level: it fills the stage held sideways too.
    await page.setViewportSize({ width: 812, height: 375 });
    await expect.poll(() => widthOf(canvas(page))).toBeGreaterThan(fitWidth * 1.8);
    await expect(level(page)).toHaveText("Fit");
  });

  test("a snapshot that fits below 25% zooms without a jump", async ({ page, baseURL }) => {
    await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
    await mockCapture(page);
    await openFolder(page);
    await createUrlProject(page, `${baseURL}/sandbox`, "Pinched site");
    await page.getByTestId("mode-comment").click();
    const fitWidth = await ready(page);
    expect(fitWidth / 1440).toBeLessThan(0.25);
    const hand = await fingers(page);
    await hand.set(sideBySide(MIDDLE, 100));
    await hand.glide(sideBySide(MIDDLE, spread(100, 1.02)), 2);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 1.02, 0);
    await hand.glide(sideBySide(MIDDLE, spread(100, 2)));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await hand.set([]);
    await expect(page.getByTestId("composer")).toHaveCount(0);
    await expect(page.getByTestId("draft-pin")).toHaveCount(0);
    // Reopened while zoomed, the surface was never drawn at Fit: a pinch still stops there.
    await page.getByTestId("mode-browse").click();
    await page.getByTestId("mode-comment").click();
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await pinch(page, 200, 40);
    await expect(level(page)).toHaveText("Fit");
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth, 0);
  });

  test("a PDF page zooms too", async ({ page }) => {
    await openFolder(page);
    await newProjectButton(page).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByRole("radio", { name: "PDF" }).click();
    await dialog.getByTestId("pdf-input").setInputFiles({
      name: "pinch.pdf",
      mimeType: "application/pdf",
      buffer: samplePdf(["Pinch"]),
    });
    await expect(dialog.getByTestId("pdf-ready")).toBeVisible();
    await dialog.getByTestId("create-project").click();
    const fitWidth = await ready(page);
    await pinch(page, 80, spread(80, 2));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
  });

  test("one finger scrolls, and joined by a second it zooms", async ({ page }) => {
    const fitWidth = await openTallImage(page);
    const scrolled = () => stage(page).evaluate((node) => node.scrollTop);
    await swipe(page, MIDDLE, -200);
    await expect.poll(scrolled).toBeGreaterThan(100);
    await expect(level(page)).toHaveText("Fit");

    // Already scrolling as the second finger lands.
    const hand = await fingers(page);
    const finger = { x: 120, y: 450 };
    await hand.set([finger]);
    await hand.glide([{ x: 120, y: 350 }]);
    const middle = { x: 180, y: 350 };
    await hand.set(sideBySide(middle, 120));
    const spot = await spotAt(page, middle, fitWidth);
    await hand.glide(sideBySide(middle, spread(120, 2)));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await expectUnder(page, spot, middle, fitWidth);
    await hand.set([]);
    expect(await pageScale(page)).toBe(1);
  });

  test("two fingers that drift apart as they scroll don't zoom", async ({ page }) => {
    const fitWidth = await openTallImage(page);
    const hand = await fingers(page);
    await hand.set(sideBySide({ x: 180, y: 450 }, 120));
    await hand.glide(sideBySide({ x: 180, y: 300 }, 132));
    await expect.poll(() => stage(page).evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
    await hand.set([]);
    await expect(level(page)).toHaveText("Fit");
    await expect(status(page)).toHaveText("");
    expect(await widthOf(canvas(page))).toBeCloseTo(fitWidth, 0);
  });

  test("in Comment mode a pinch places no pin, however it ends, and a tap then does", async ({
    page,
  }) => {
    await openTallImage(page);
    await page.getByTestId("mode-comment").click();
    await expect(page.getByTestId("comment-overlay")).toBeVisible();
    const composer = page.getByTestId("composer");
    // Two fingers down and up without moving, then a pinch with one finger off before the other.
    const hand = await fingers(page);
    await hand.set(sideBySide(MIDDLE, 100));
    await hand.set([]);
    const [left, right] = sideBySide(MIDDLE, 200);
    await hand.set(sideBySide(MIDDLE, 100));
    await hand.glide([left, right]);
    await hand.set([left]);
    await hand.glide([{ x: left.x + 10, y: left.y - 30 }], 3);
    await hand.set([]);
    await expect(level(page)).not.toHaveText("Fit");
    // Time for a late click.
    await page.waitForTimeout(400);
    await expect(composer).toHaveCount(0);
    await expect(page.getByTestId("draft-pin")).toHaveCount(0);
    await page.touchscreen.tap(MIDDLE.x, MIDDLE.y);
    await expect(composer).toBeVisible();
    await expect(page.getByTestId("draft-pin")).toHaveCount(1);
  });

  test("a pinch from a pin neither opens nor moves it, and lets go of one being dragged", async ({
    page,
  }) => {
    const fitWidth = await openTallImage(page);
    await postComment(page, "Logo is blurry.", { x: 120, y: 200 }, "Ana");
    await hideComments(page);
    await page.getByTestId("mode-browse").click();
    const pin = anaPin(page);
    await settled(pin);
    let saves = 0;
    page.on("request", (request) => {
      if (request.method() === "PATCH") saves += 1;
    });
    const place = () => pin.evaluate((node: HTMLElement) => `${node.style.left} ${node.style.top}`);
    const placed = await place();
    const tip = await box(pin);
    const onPin = { x: tip.x + 14, y: tip.y + 30 };
    const beside = { x: onPin.x + 80, y: onPin.y };

    const hand = await fingers(page);
    await hand.set([onPin]);
    await hand.set([onPin, beside]);
    await hand.glide([onPin, { x: onPin.x + spread(80, 2), y: onPin.y }]);
    await hand.set([onPin]);
    await hand.glide([{ x: onPin.x + 20, y: onPin.y + 20 }], 3);
    await hand.set([]);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await page.waitForTimeout(400);
    await expect(page.getByTestId("pin-popover")).toHaveCount(0);
    expect(await place()).toBe(placed);
    // The same size on the screen as before.
    expect(await widthOf(pin)).toBeCloseTo(tip.width, 0);

    // A pointer that drags pins (a pen, here the mouse) has lifted it as two fingers land.
    await page.mouse.move(onPin.x, onPin.y);
    await page.mouse.down();
    await page.mouse.move(onPin.x + 30, onPin.y + 30, { steps: 5 });
    await expect(pin).toHaveAttribute("data-lifted", "true");
    await hand.set(sideBySide({ x: 200, y: 500 }, 100));
    await expect(pin).not.toHaveAttribute("data-lifted", "true");
    await page.mouse.move(onPin.x + 60, onPin.y + 60, { steps: 5 });
    await expect(pin).not.toHaveAttribute("data-lifted", "true");
    await hand.set([]);
    await page.mouse.up();
    expect(await place()).toBe(placed);
    expect(saves).toBe(0);
  });

  test("moving a pin from More, a pinch leaves its preview where it is", async ({ page }) => {
    await openTallImage(page);
    await postComment(page, "Logo is blurry.", { x: 120, y: 200 }, "Ana");
    await hideComments(page);
    await anaPin(page).click();
    await page
      .getByTestId("pin-popover")
      .getByRole("button", { name: /^Actions/ })
      .click();
    await page.getByRole("menuitem", { name: "Move pin" }).click();
    const bar = page.getByTestId("pin-move-bar");
    const save = bar.getByRole("button", { name: "Save" });
    await expect(bar).toBeVisible();
    await pinch(page, 100, 150);
    await expect(level(page)).not.toHaveText("Fit");
    await page.waitForTimeout(400);
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await page.touchscreen.tap(MIDDLE.x, MIDDLE.y);
    await expect(save).not.toHaveAttribute("aria-disabled", "true");
  });

  test("over a pin's popover and the header, a pinch zooms the page, and back out from anywhere", async ({
    page,
  }) => {
    const fitWidth = await openTallImage(page);
    await postComment(page, "Too small to read. ".repeat(12), { x: 60, y: 60 }, "Ana");
    await hideComments(page);
    await anaPin(page).click();
    const popover = page.getByTestId("pin-popover");
    await settled(popover);
    const { x, y, width, height } = await box(popover);
    const onPopover = { x: x + width / 2, y: y + height / 2 };
    await pinch(page, 60, 150, onPopover);
    await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
    await expect(level(page)).toHaveText("Fit");
    await expect(popover).toBeVisible();
    // The stage may be all there is on the screen now: the way out works on it.
    const zoomedTo = await pageScale(page);
    await pinch(page, 260, 40, { x: 187, y: 300 });
    await expect.poll(() => pageScale(page)).toBeLessThan(zoomedTo);
    for (let time = 0; time < 2; time += 1) await pinch(page, 260, 40, { x: 187, y: 300 });
    await expect.poll(() => pageScale(page)).toBeCloseTo(1, 1);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth, 0);
    // The page back at its own size, the design zooms again.
    await pinch(page, 80, spread(80, 2));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    expect(await pageScale(page)).toBeCloseTo(1, 1);
    await pinch(page, 60, 150, { x: 187, y: 28 });
    await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
  });

  test("over the composer a pinch zooms the page, and the comment stays as written", async ({
    page,
  }) => {
    await openTallImage(page);
    const composer = await dropPin(page, { x: 60, y: 60 });
    await settled(composer);
    const words = composer.getByLabel("Comment", { exact: true });
    await words.fill("Half a thought");
    const { x, y, width, height } = await box(composer);
    await pinch(page, 60, 150, { x: x + width / 2, y: y + height / 2 });
    await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
    await expect(level(page)).toHaveText("Fit");
    await expect(composer).toBeVisible();
    await expect(words).toHaveValue("Half a thought");
  });

  test("over the comments list a pinch zooms the page", async ({ page }) => {
    await openTallImage(page);
    await postComment(page, "Too small to read. ".repeat(12), { x: 60, y: 60 }, "Ana");
    await showComments(page);
    const card = page.getByTestId("comment-card");
    await settled(card);
    const { x, y, width, height } = await box(card);
    await pinch(page, 60, 150, { x: x + width / 2, y: y + height / 2 });
    await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
    await expect(level(page)).toHaveText("Fit");
    await expect(card).toBeVisible();
  });

  test("a third finger changes nothing, down, moving or up", async ({ page }) => {
    const fitWidth = await openTallImage(page);
    await page.getByTestId("mode-comment").click();
    const spot = await spotAt(page, MIDDLE, fitWidth);
    const hand = await fingers(page);
    const third = { x: 300, y: 560 };
    await hand.set(sideBySide(MIDDLE, 60));
    await hand.glide(sideBySide(MIDDLE, spread(60, 2)));
    const two = sideBySide(MIDDLE, spread(60, 2));
    await hand.set([...two, third]);
    await hand.glide([...two, { x: 250, y: 480 }]);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await expectUnder(page, spot, MIDDLE, fitWidth);
    // The first two still zoom, with it down and once it's off.
    await hand.glide([...sideBySide(MIDDLE, spread(60, 2.5)), { x: 250, y: 480 }]);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2.5, 0);
    await hand.set(sideBySide(MIDDLE, spread(60, 2.5)));
    await hand.glide(sideBySide(MIDDLE, spread(60, 3)));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 3, 0);
    await expectUnder(page, spot, MIDDLE, fitWidth);
    await hand.set([]);
    // Time for a late click.
    await page.waitForTimeout(400);
    await expect(page.getByTestId("draft-pin")).toHaveCount(0);
    expect(await pageScale(page)).toBe(1);
  });

  test("a pinch the system takes away ends where it was, and the next touches work", async ({
    page,
  }) => {
    const fitWidth = await openTallImage(page);
    await page.getByTestId("mode-comment").click();
    const hand = await fingers(page);
    await hand.set(sideBySide(MIDDLE, 60));
    await hand.glide(sideBySide(MIDDLE, spread(60, 2)));
    await hand.cancel();
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    // Said, as at the end of any pinch.
    const percent = Math.round(((fitWidth * 2) / IMAGE.width) * 100);
    await expect(status(page)).toHaveText(`Zoom ${percent}%`);
    await pinch(page, 60, spread(60, 1.5));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 3, 0);
    await expect(page.getByTestId("draft-pin")).toHaveCount(0);
    await page.touchscreen.tap(MIDDLE.x, MIDDLE.y);
    await expect(page.getByTestId("draft-pin")).toHaveCount(1);
  });

  test("another page keeps the zoom, one that comes mid-pinch too, and takes pinches", async ({
    page,
  }) => {
    const fitWidth = await openTwoPages(page);
    const next = page.getByRole("button", { name: "Next page" });
    await pinch(page, 60, spread(60, 2));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);
    await next.click();
    await expect(page.getByRole("img", { name: /page 2 of 2/ })).toBeVisible();
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 2, 0);

    // The page under the fingers goes: what they do next is over, and lifting them is no tap.
    await page.getByTestId("mode-comment").click();
    const hand = await fingers(page);
    await hand.set(sideBySide(MIDDLE, 60));
    await hand.glide(sideBySide(MIDDLE, spread(60, 1.5)));
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 3, 0);
    await page
      .getByRole("button", { name: "Previous page" })
      .evaluate((button: HTMLElement) => button.click());
    await expect(page.getByRole("img", { name: /page 1 of 2/ })).toBeVisible();
    await hand.glide(sideBySide(MIDDLE, spread(60, 2)));
    await hand.set([]);
    await page.waitForTimeout(400);
    await expect(page.getByTestId("draft-pin")).toHaveCount(0);
    await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * 3, 0);
    await pinch(page, 200, 120);
    await expect.poll(() => widthOf(canvas(page))).toBeLessThan(fitWidth * 2.5);
    await page.touchscreen.tap(MIDDLE.x, MIDDLE.y);
    await expect(page.getByTestId("draft-pin")).toHaveCount(1);
  });

  test("a guest's shared link zooms the same way", async ({ page, browser }) => {
    const guest = await openAsGuest(browser, await shareImageProject(page, "guest-pinch.png"));
    const fitWidth = await ready(guest);
    const { y, height } = await box(canvas(guest));
    const middle = { x: 180, y: y + height / 2 };
    const spot = await spotAt(guest, middle, fitWidth);
    await pinch(guest, 60, spread(60, 4), middle);
    await expect.poll(() => widthOf(canvas(guest))).toBeCloseTo(fitWidth * 4, 0);
    await expectUnder(guest, spot, middle, fitWidth);
    await expect(guest.getByTestId("composer")).toHaveCount(0);
    await guest.context().close();
  });
});

/** The composer's and the popover's width, and how far from their pin's tip they sit either side. */
const BESIDE = { width: 304, right: 44, left: 8 };

for (const [name, viewport] of [
  ["a tablet", { width: 768, height: 1024 }],
  ["a sideways tablet", { width: 1024, height: 768 }],
] as const) {
  test.describe(`on ${name}, zoomed with nothing to scroll`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    test.beforeEach(({ isMobile: _ }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
    });

    /** On the design, the furthest right a pin still has what it opens on its right. */
    async function lastRoom(page: Page): Promise<Point> {
      const [area, design] = [await box(stage(page)), await box(canvas(page))];
      const right = area.x + area.width - 8;
      return { x: Math.floor(right - BESIDE.width - BESIDE.right - design.x) - 4, y: 60 };
    }

    /**
     * Zooms the design `times` as large from its top left corner: one finger near it (`near`, from
     * the corner), and one `apart` px to the right that moves away. Both also move down as far as
     * the design grows over them, so the stage, at its top left, has nowhere to scroll.
     */
    async function growFromCorner(page: Page, near: Point, apart: number, times: number) {
      const scrolled = () => stage(page).evaluate((node) => [node.scrollLeft, node.scrollTop]);
      expect(await scrolled()).toEqual([0, 0]);
      const { x, y, width } = await box(canvas(page));
      const corner = { x: x + near.x, y: y + near.y };
      const down = corner.y + near.y;
      const hand = await fingers(page);
      await hand.set([corner]);
      await hand.set([corner, { x: corner.x + apart, y: corner.y }]);
      await hand.glide([
        { x: corner.x, y: down },
        { x: corner.x + spread(apart, times), y: down },
      ]);
      await hand.set([]);
      await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(width * times, 0);
      expect(await scrolled()).toEqual([0, 0]);
    }

    /** `opened` is on `side` of its pin, and inside the stage. */
    async function expectBeside(
      page: Page,
      opened: Locator,
      pinTestId: string,
      side: "left" | "right",
    ) {
      await expect
        .poll(async () => {
          const [area, panel] = [await box(stage(page)), await box(opened)];
          // Its tip is its left edge, whatever its scale.
          const tip = await box(page.getByTestId(pinTestId).last());
          const gap =
            side === "right"
              ? panel.x - tip.x - BESIDE.right
              : tip.x - panel.x - panel.width - BESIDE.left;
          return {
            beside: Math.abs(gap) < 2,
            inside: panel.x >= area.x && panel.x + panel.width <= area.x + area.width,
          };
        })
        .toEqual({ beside: true, inside: true });
    }

    test("the composer stays beside its pin", async ({ page }) => {
      await openTallImage(page);
      const at = await lastRoom(page);
      const composer = await dropPin(page, at);
      await settled(composer);
      await expectBeside(page, composer, "draft-pin", "right");
      await growFromCorner(page, { x: 10, y: 10 }, 80, 1.4);
      await expectBeside(page, composer, "draft-pin", "left");
    });

    test("a pin's popover stays beside it, with both fingers on pins", async ({ page }) => {
      await openTallImage(page);
      const corner = { x: 6, y: 60 };
      const at = await lastRoom(page);
      await postComment(page, "In the corner.", corner, "Ana");
      await postComment(page, "Beside the edge.", at);
      await hideComments(page);
      await page.getByTestId("mode-browse").click();
      await page.getByRole("button", { name: "Comment 2 by Ana", exact: true }).click();
      const popover = page.getByTestId("pin-popover");
      await settled(popover);
      // Posting the comments may have scrolled it.
      await stage(page).evaluate((node) => node.scrollTo({ top: 0, behavior: "instant" }));
      await expectBeside(page, popover, "pin", "right");
      // On the pins' heads, above their tips.
      await growFromCorner(page, { x: 20, y: 42 }, at.x - 6, 1.4);
      await expectBeside(page, popover, "pin", "left");
    });
  });
}

/** A signed-out phone on the link, past the review guide. */
async function openAsGuest(browser: Browser, link: string): Promise<Page> {
  const context = await browser.newContext({ ...PHONE, storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  expect((await guest.goto(link))?.status()).toBe(200);
  return guest;
}

test("on a desktop, the wheel zooms as it did", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "A mouse and its wheel.");
  const fitWidth = await openTallImage(page);
  const { x, y, width } = await box(stage(page));
  const pointer = { x: x + width / 2 + 50, y: y + 300 };
  const spot = await spotAt(page, pointer, fitWidth);
  await page.mouse.move(pointer.x, pointer.y);
  // A plain wheel scrolls.
  await page.mouse.wheel(0, 120);
  await expect.poll(() => stage(page).evaluate((node) => node.scrollTop)).toBe(120);
  await page.mouse.wheel(0, -120);
  await expect.poll(() => stage(page).evaluate((node) => node.scrollTop)).toBe(0);
  await page.keyboard.down("Control");
  for (let notch = 0; notch < 3; notch += 1) await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(() => widthOf(canvas(page))).toBeCloseTo(fitWidth * Math.exp(0.6), 0);
  await expectUnder(page, spot, pointer, fitWidth);
  await expect(status(page)).toHaveText(/^Zoom \d+%$/);
});
