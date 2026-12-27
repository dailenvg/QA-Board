import AxeBuilder from "@axe-core/playwright";
import { devices, type Browser, type Locator, type Page } from "@playwright/test";
import { SIGNED_OUT } from "./auth-fixtures";
import { expect, test } from "./test";
import {
  createImageProject,
  folderMenu,
  hideComments,
  newProjectButton,
  openFolder,
  postComment,
  seedWorkspace,
  settled,
  shareImageProject,
  skipReviewGuide,
} from "./squint-fixtures";
import { FLICK, swipe } from "./touch";
import { WORKSPACE_SEED } from "./workspace-seed";

/*
 * Dialogs and menus are bottom sheets in the app layout (phones and touch tablets), swiped down
 * to close; on desktop they stay a box in the middle and a popup by its button.
 */

const PHONE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
/** An iPad held sideways: wide enough for desktop, but a finger and no hover. */
const TABLET = {
  userAgent: devices["iPad (gen 7)"].userAgent,
  viewport: { width: 1180, height: 820 },
  hasTouch: true,
  isMobile: true,
};

const menuSheet = (page: Page): Locator => page.getByTestId("menu-sheet");

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

/** The middle of `target`, where a finger lands. */
async function middle(target: Locator): Promise<{ x: number; y: number }> {
  const { x, y, width, height } = await box(target);
  return { x: x + width / 2, y: y + height / 2 };
}

/**
 * Where `target` ends once it has stopped: NaN while it moves between frames. A spring's last
 * pixel takes several frames, so being close to its place isn't being in it.
 */
const bottomAtRest = (target: Locator): Promise<number> =>
  target.evaluate(async (node) => {
    const { bottom } = node.getBoundingClientRect();
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise(requestAnimationFrame);
      if (node.getBoundingClientRect().bottom !== bottom) return NaN;
    }
    return bottom;
  });

/** The sheet is flat against the bottom of the screen, centred, once it has come to rest. */
async function expectAtBottom(page: Page, sheet: Locator): Promise<void> {
  await settled(sheet);
  const screen = page.viewportSize()!;
  await expect.poll(() => bottomAtRest(sheet)).toBeCloseTo(screen.height, 1);
  const { x, width } = await box(sheet);
  expect(x + width / 2).toBeCloseTo(screen.width / 2, 0);
  if (screen.width < 640) expect(width).toBe(screen.width);
}

const grabber = (sheet: Locator): Locator => sheet.getByTestId("sheet-grabber");

const pageOverflow = (page: Page): Promise<string> =>
  page.evaluate(() => document.body.style.overflow);

for (const [name, device] of [
  ["a phone", PHONE],
  ["a tablet held sideways", TABLET],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(device);
    // These set the device themselves, so one Chromium project is enough.
    test.beforeEach(({ isMobile: _ }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
    });

    test("a dialog is a sheet that a swipe from its top closes", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      const opener = page.getByTestId("page-new-folder");
      await opener.click();
      const dialog = page.getByRole("dialog", { name: /^New folder/ });
      await expectAtBottom(page, dialog);
      expect(await pageOverflow(page)).toBe("hidden");

      // Not far enough: it springs back, still open.
      await swipe(page, await middle(grabber(dialog)), 50);
      await expectAtBottom(page, dialog);

      // From a field, a button or the space around them, it doesn't move.
      const at = (await box(dialog)).y;
      for (const part of [
        dialog.getByLabel("Folder name"),
        dialog.getByRole("button", { name: "Create folder" }),
        dialog.getByRole("button", { name: "Close" }),
      ]) {
        await swipe(page, await middle(part), 200);
        await expect(dialog).toBeVisible();
        expect((await box(dialog)).y).toBeCloseTo(at, 0);
      }

      await swipe(page, await middle(grabber(dialog)), 160);
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(await pageOverflow(page)).toBe("");

      // From its title too, and a quick flick needn't go as far. It opens again in its place.
      await opener.click();
      await expectAtBottom(page, dialog);
      await swipe(page, await middle(dialog.getByRole("heading")), 90, FLICK);
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });

    test("a menu is a sheet with its name, Close and full rows", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      const sheet = menuSheet(page);
      const open = async () => {
        await folderMenu(page).click();
        await expectAtBottom(page, sheet);
      };
      const expectClosed = async () => {
        await expect(sheet).toHaveCount(0);
        await expect(folderMenu(page)).toBeFocused();
        expect(await pageOverflow(page)).toBe("");
      };

      await open();
      await expect(sheet.getByRole("heading", { name: "Folder actions" })).toBeVisible();
      const menu = sheet.getByRole("menu", { name: "Folder actions" });
      const items = menu.getByRole("menuitem");
      await expect(items.first()).toBeFocused();
      const { width } = await box(sheet);
      for (const item of await items.all()) {
        const row = await box(item);
        // 44 px, give or take sub-pixel rounding.
        expect(row.height).toBeGreaterThanOrEqual(43.9);
        expect(row.width).toBeGreaterThan(width - 32);
      }
      const close = sheet.getByRole("button", { name: "Close" });
      const target = await box(close);
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(43.9);
      // All of it takes a tap: the grabber's strip doesn't lie over its top.
      const reached = await close.evaluate((node) => {
        const { x, y, width } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + 2));
      });
      expect(reached).toBe(true);
      const axe = await new AxeBuilder({ page }).include('[data-testid="menu-sheet"]').analyze();
      expect(axe.violations.map(({ id }) => id)).toEqual([]);

      // A swipe on a row neither closes the menu nor picks it.
      await swipe(page, await middle(items.first()), 200);
      await expectAtBottom(page, sheet);
      await swipe(page, await middle(grabber(sheet)), 20);
      await expectAtBottom(page, sheet);

      await swipe(page, await middle(grabber(sheet)), 160);
      await expectClosed();

      await open();
      await close.click();
      await expectClosed();

      await open();
      await page.touchscreen.tap(20, 20);
      await expectClosed();

      await open();
      await page.keyboard.press("End");
      await expect(items.last()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(items.first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expectClosed();

      await open();
      await page.keyboard.press("Tab");
      await expectClosed();
    });

    test("a menu's item opens its dialog in the menu's place", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      await folderMenu(page).click();
      await menuSheet(page).getByRole("menuitem", { name: "Rename" }).click();
      const dialog = page.getByTestId("menu-sheet").or(page.getByRole("dialog"));
      // The menu has left, and the dialog alone holds the page still.
      await expect(dialog).toHaveCount(1);
      await expectAtBottom(page, dialog);
      expect(await pageOverflow(page)).toBe("hidden");
      await swipe(page, await middle(grabber(dialog)), 160);
      await expect(dialog).toHaveCount(0);
      await expect(folderMenu(page)).toBeFocused();
      expect(await pageOverflow(page)).toBe("");
    });

    test("a menu over a pin's popover closes alone", async ({ page }) => {
      await openFolder(page);
      await createImageProject(page, "sheets.png");
      await postComment(page, "Logo is blurry.", { x: 100, y: 80 }, "Ana");
      await hideComments(page);
      await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
      const popover = page.getByTestId("pin-popover");
      const more = popover.getByRole("button", { name: "Actions for comment 1" });
      const sheet = menuSheet(page);
      const open = async () => {
        await more.click();
        await expectAtBottom(page, sheet);
      };
      const expectAlone = async () => {
        await expect(sheet).toHaveCount(0);
        await expect(popover).toBeVisible();
        await expect(more).toBeFocused();
      };

      await open();
      await swipe(page, await middle(grabber(sheet)), 160);
      await expectAlone();
      await open();
      await page.touchscreen.tap(20, 20);
      await expectAlone();
      await open();
      await sheet.getByRole("button", { name: "Close" }).click();
      await expectAlone();
      await open();
      await sheet.getByRole("menuitemradio", { name: "Must fix" }).click();
      await expectAlone();
      await expect(popover).toContainText("Must fix");

      // Escape from Close, which is outside the menu itself: the sheet first, then the popover.
      await open();
      await sheet.getByRole("button", { name: "Close" }).focus();
      await page.keyboard.press("Escape");
      await expectAlone();
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
    });
  });
}

for (const [name, device] of [
  ["a short phone", { ...PHONE, viewport: { width: 375, height: 667 } }],
  ["a tablet held sideways", TABLET],
] as const) {
  test.describe(`on ${name}, a dialog taller than its sheet`, () => {
    test.use(device);
    test.beforeEach(({ isMobile: _ }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
    });

    test("keeps its description above its body", async ({ page }) => {
      await shareImageProject(page, "overflow.png");
      await page.getByTestId("share-button").click();
      const dialog = page.getByTestId("share-dialog");
      await expect(dialog.getByTestId("copy-share-link")).toBeAttached();
      await expectAtBottom(page, dialog);
      const { overflows, gap } = await dialog.evaluate((panel) => {
        const description = document.getElementById(panel.getAttribute("aria-describedby") ?? "");
        const body = [...panel.children].find((part) =>
          part.contains(description),
        )?.nextElementSibling;
        if (!description || !body) throw new Error("No description or body.");
        return {
          overflows: panel.scrollHeight > panel.clientHeight,
          gap: body.getBoundingClientRect().top - description.getBoundingClientRect().bottom,
        };
      });
      expect(overflows).toBe(true);
      expect(gap).toBeGreaterThanOrEqual(0);
    });
  });
}

test.describe("on a phone, a sheet", () => {
  test.use(PHONE);
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
  });

  test("taller than the screen scrolls under its title, and stays open", async ({ page }) => {
    await openFolder(page);
    await createImageProject(page, "sheets.png");
    await postComment(page, "Logo is blurry.", { x: 100, y: 80 }, "Ana");
    await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
    await page.getByTestId("pin-popover").getByTestId("comment-more").click();
    const sheet = menuSheet(page);
    await expectAtBottom(page, sheet);
    await page.setViewportSize({ width: 375, height: 320 });
    await expectAtBottom(page, sheet);
    const last = sheet.getByRole("menuitem", { name: "Get info" });
    await expect(last).not.toBeInViewport();
    const from = await middle(sheet.getByRole("menuitemradio", { name: "Must fix" }));
    // Up, then down past the top of the list: the rows scroll, the sheet stays.
    await swipe(page, from, -400);
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
    await swipe(page, { x: from.x, y: 150 }, 160);
    await swipe(page, { x: from.x, y: 150 }, 160);
    await expectAtBottom(page, sheet);
  });

  test("with reduced motion, closes by a swipe and goes back at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await folderMenu(page).click();
    const sheet = menuSheet(page);
    await expectAtBottom(page, sheet);
    await swipe(page, await middle(grabber(sheet)), 20);
    await expectAtBottom(page, sheet);
    await swipe(page, await middle(grabber(sheet)), 160);
    await expect(sheet).toHaveCount(0);
  });

  test("sits above the keyboard, and still closes by a swipe", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    await newProjectButton(page).click();
    const sheet = page.getByTestId("new-project-dialog");
    await expectAtBottom(page, sheet);
    // Emulated phones have no keyboard: the visual viewport says one opened.
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", { value: 420 });
      window.visualViewport?.dispatchEvent(new Event("resize"));
    });
    const bottom = async () => {
      const { y, height } = await box(sheet);
      return Math.round(y + height);
    };
    await expect.poll(bottom).toBe(408);
    await swipe(page, await middle(grabber(sheet)), 20);
    await expect.poll(bottom).toBe(408);
    // Scrolled, its grabber is still there to swipe.
    await sheet.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(grabber(sheet)).toBeInViewport({ ratio: 1 });
    await swipe(page, await middle(grabber(sheet)), 160);
    await expect(sheet).toHaveCount(0);
    await expect(newProjectButton(page)).toBeFocused();
  });

  test("a guest gets them too, and one that's sending can't be swiped away", async ({
    page,
    browser,
  }) => {
    const link = await shareImageProject(page, "guest-sheets.png");
    const guest = await openAsGuest(browser, link);
    await postComment(guest, "Bigger, please.", { x: 100, y: 80 }, "Cleo");

    const exporting = guest.getByTestId("export-menu");
    await exporting.click();
    await expectAtBottom(guest, menuSheet(guest));
    await swipe(guest, await middle(grabber(menuSheet(guest))), 160);
    await expect(menuSheet(guest)).toHaveCount(0);
    await expect(exporting).toBeFocused();

    await guest.getByRole("button", { name: "Finish review" }).click();
    const dialog = guest.getByTestId("finish-review-dialog");
    await expectAtBottom(guest, dialog);
    await swipe(guest, await middle(grabber(dialog)), 160);
    await expect(dialog).toHaveCount(0);

    // Held on its way: the dialog stays until it's answered.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await guest.route("**/api/s/*/sign-off", async (route) => {
      await held;
      await route.continue();
    });
    await guest.getByRole("button", { name: "Finish review" }).click();
    await expectAtBottom(guest, dialog);
    await expect(grabber(dialog).locator("span")).toBeVisible();
    await dialog.getByTestId("finish-review-submit").click();
    await expect(dialog.getByTestId("finish-review-submit")).toHaveText("Finishing…");
    // No bar to pull while it can't be closed.
    await expect(grabber(dialog).locator("span")).toBeHidden();
    const at = (await box(dialog)).y;
    await swipe(guest, await middle(grabber(dialog)), 200);
    await expect(dialog).toBeVisible();
    expect((await box(dialog)).y).toBeCloseTo(at, 0);
    release();
    await expect(dialog).toHaveCount(0);
    await guest.context().close();
  });
});

/** A signed-out phone on the link, past the review guide. */
async function openAsGuest(browser: Browser, link: string): Promise<Page> {
  const context = await browser.newContext({ ...PHONE, storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  expect((await guest.goto(link))?.status()).toBe(200);
  return guest;
}

test("dragging a sheet's top closes it @webkit", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Sheets are the app layout's.");
  await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
  await folderMenu(page).click();
  const sheet = menuSheet(page);
  await expectAtBottom(page, sheet);
  const { x, y } = await middle(grabber(sheet));
  const drag = async (distance: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + distance, { steps: 10 });
    // At rest before it's let go, so the distance decides, not the speed.
    await page.waitForTimeout(150);
    await page.mouse.up();
  };
  await drag(20);
  await expectAtBottom(page, sheet);
  await drag(160);
  await expect(sheet).toHaveCount(0);
  await expect(folderMenu(page)).toBeFocused();
});

test.describe("on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "The same window in every project.");
  });

  test("a menu stays by its button and a dialog in the middle", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await folderMenu(page).click();
    const menu = page.getByRole("menu", { name: "Folder actions" });
    await settled(menu);
    await expect(menuSheet(page)).toHaveCount(0);
    const trigger = await box(folderMenu(page));
    await expect
      .poll(async () => Math.round((await box(menu)).y - (trigger.y + trigger.height)))
      .toBe(4);
    const popup = await box(menu);
    const lined = [popup.x - trigger.x, popup.x + popup.width - (trigger.x + trigger.width)];
    expect(Math.min(...lined.map(Math.abs))).toBeLessThan(1);

    await menu.getByRole("menuitem", { name: "Rename" }).click();
    const dialog = page.getByRole("dialog");
    await settled(dialog);
    await expect(grabber(dialog)).toBeHidden();
    await expect
      .poll(async () => {
        const { y, height } = await box(dialog);
        return Math.abs(y + height / 2 - 400);
      })
      .toBeLessThan(1);
    // Dragging its title does nothing.
    const { x, y } = await middle(dialog.getByRole("heading"));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 300, { steps: 10 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    expect((await middle(dialog)).y).toBeCloseTo(400, 0);
  });
});
