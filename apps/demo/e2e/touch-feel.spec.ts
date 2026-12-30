import { devices, type Locator, type Page } from "@playwright/test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  createImageProject,
  folderCard,
  hideComments,
  openFolder,
  postComment,
  seedWorkspace,
  settled,
} from "./squint-fixtures";
import { expect, test } from "./test";
import { swipe } from "./touch";
import { WORKSPACE_SEED } from "./workspace-seed";

/*
 * How the app feels under a finger: the screen's edges, typing, scrolling and pressing, on phones
 * and tablets, and that a desktop with a mouse keeps what it had.
 */

const PHONE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const SIDEWAYS_PHONE = { ...PHONE, viewport: { width: 812, height: 375 } };
const IPAD = { userAgent: devices["iPad (gen 7)"].userAgent, hasTouch: true, isMobile: true };
const TABLET = { ...IPAD, viewport: { width: 820, height: 1180 } };
const SIDEWAYS_TABLET = { ...IPAD, viewport: { width: 1180, height: 820 } };
const DESKTOP = { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false };

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** A notched phone's edges, upright and sideways. */
const UPRIGHT: Insets = { top: 59, right: 0, bottom: 34, left: 0 };
const SIDEWAYS: Insets = { top: 0, right: 59, bottom: 21, left: 59 };

/** Emulated devices have no notch: the tokens say one is there. */
async function addNotch(page: Page, { top, right, bottom, left }: Insets): Promise<void> {
  await page.addStyleTag({
    content: `:root { --safe-top: ${top}px; --safe-right: ${right}px; --safe-bottom: ${bottom}px; --safe-left: ${left}px; }`,
  });
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

/** `target`, once at rest, lies clear of every edge the notch takes. */
async function expectClear(page: Page, target: Locator, insets: Insets): Promise<void> {
  await settled(target);
  const screen = page.viewportSize()!;
  await expect
    .poll(async () => {
      const { x, y, width, height } = await box(target);
      return [
        y >= insets.top && "top",
        x + width <= screen.width - insets.right && "right",
        y + height <= screen.height - insets.bottom && "bottom",
        x >= insets.left && "left",
      ];
    })
    .toEqual(["top", "right", "bottom", "left"]);
}

/** The text sizes of every visible field that's typed in, in px. */
function fieldSizes(page: Page): Promise<number[]> {
  return page
    .locator(
      'input:visible:not([type="radio"], [type="checkbox"], [type="file"], [type="color"], [type="range"]), textarea:visible',
    )
    .evaluateAll((fields) => fields.map((field) => parseFloat(getComputedStyle(field).fontSize)));
}

const sidewaysOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const rootOverscroll = (page: Page): Promise<string> =>
  page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY);

/** These set the device themselves, so one Chromium project is enough. */
function onceOnly(): void {
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The same device in every project.");
  });
}

for (const [name, device] of [
  ["a phone", PHONE],
  ["a sideways phone", SIDEWAYS_PHONE],
  ["a tablet", TABLET],
  ["a sideways tablet", SIDEWAYS_TABLET],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(device);
    onceOnly();

    test("every field's text is 16px or more, so focusing one doesn't zoom", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      const expectLarge = async () => {
        await expect.poll(async () => (await fieldSizes(page)).length).toBeGreaterThan(0);
        expect(Math.min(...(await fieldSizes(page)))).toBeGreaterThanOrEqual(16);
      };
      await page.getByTestId("page-new-folder").click();
      await expectLarge();
      await page.keyboard.press("Escape");
      await page.goto("/account/profile");
      await expectLarge();
      await page.goto("/account/members");
      await page.getByTestId("invite-input").waitFor();
      await expectLarge();
      await openFolder(page);
      await createImageProject(page, "fields.png");
      await postComment(page, "Logo is blurry.", { x: 60, y: 60 }, "Ana");
      await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
      const popover = page.getByTestId("pin-popover");
      await expect(popover).toBeVisible();
      await expectLarge();
      // The keys are a real keyboard's: no hint for them here, seen or read.
      await expect(popover.getByText(/^Enter to send/)).toBeHidden();
      await expect(popover.getByRole("textbox", { name: "Reply" })).not.toHaveAccessibleDescription(
        /Enter to send/,
      );
    });

    test("pulling down reloads a normal page, but not the viewer", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, `/f/${WORKSPACE_SEED.folders[0]!.id}`);
      const card = page.getByTestId("project-card").filter({ hasText: "Hero shot" });
      await expect(card).toBeVisible();
      expect(await rootOverscroll(page)).toBe("auto");
      await card.getByRole("link").click();
      await expect(page.getByTestId("canvas-area")).toBeVisible();
      await expect.poll(() => rootOverscroll(page)).toBe("none");
      // Back without a reload: the rule goes with the viewer.
      await page.evaluate(() => Object.assign(window, { sameDocument: true }));
      await page.getByRole("link", { name: /^Back to/ }).click();
      await expect(card).toBeVisible();
      await expect.poll(() => rootOverscroll(page)).toBe("auto");
      expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
    });

    test("controls are pressed, not selected; words stay selectable", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      const style = (target: Locator) =>
        target.evaluate((node) => {
          const { userSelect, touchAction } = getComputedStyle(node);
          const highlight = getComputedStyle(node).getPropertyValue("-webkit-tap-highlight-color");
          return { userSelect, touchAction, highlight };
        });
      const pressed = {
        userSelect: "none",
        touchAction: "manipulation",
        highlight: "rgba(0, 0, 0, 0)",
      };
      expect(await style(page.getByTestId("page-new-folder"))).toEqual(pressed);
      expect(await style(page.getByTestId("app-bar").getByRole("link").first())).toEqual(pressed);
      expect((await style(page.getByTestId("app-title"))).userSelect).toBe("auto");
      await page.getByTestId("page-new-folder").click();
      const dialog = page.getByRole("dialog", { name: /^New folder/ });
      // Drag handles keep their own.
      expect((await style(dialog.getByTestId("sheet-grabber"))).touchAction).toBe("none");
      expect((await style(dialog.getByLabel("Folder name"))).userSelect).toBe("auto");
    });

    test("folder cards stay where they first show", async ({ page }) => {
      await page.addInitScript(() => {
        const tops = new Set<number>();
        const watch = () => {
          const card = document.querySelector<HTMLElement>('[data-testid="folder-card"]');
          // In its list, whatever its entrance moves.
          if (card) tops.add(card.offsetTop);
          requestAnimationFrame(watch);
        };
        watch();
        Object.assign(window, { cardTops: () => [...tops] });
      });
      await seedWorkspace(page, WORKSPACE_SEED, "/folders");
      await expect(folderCard(page, "Client work").getByTestId("glass-folder")).toHaveAttribute(
        "data-entered",
        "true",
      );
      const tops = await page.evaluate(() =>
        (window as unknown as { cardTops: () => number[] }).cardTops(),
      );
      expect(tops).toHaveLength(1);
      // Pulled up over its empty headroom from the start.
      expect(tops[0]).toBeLessThan(0);
    });
  });
}

for (const [name, device, insets] of [
  ["a notched phone", PHONE, UPRIGHT],
  ["a notched phone held sideways", SIDEWAYS_PHONE, SIDEWAYS],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(device);
    onceOnly();

    test("the workspace and a dialog keep clear of the edges", async ({ page }) => {
      await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
      await addNotch(page, insets);
      const header = page.getByTestId("app-header");
      const screen = page.viewportSize()!;
      // The header's background reaches every edge it lies on; what's in it doesn't.
      const { x, y, width, height } = await box(header);
      expect({ x, y, width }).toEqual({ x: 0, y: 0, width: screen.width });
      expect(height).toBe(56 + insets.top);
      // Its arrow: the target around it reaches into the gutter, as it does without a notch.
      await expectClear(page, header.getByTestId("app-back").locator("svg"), insets);
      await expectClear(page, header.getByTestId("app-title"), insets);
      await expectClear(page, page.getByTestId("app-bar").getByRole("list"), insets);

      await page.getByTestId("page-new-folder").click();
      const dialog = page.getByRole("dialog", { name: /^New folder/ });
      await expectClear(page, dialog.getByRole("button", { name: "Close" }), insets);
      await expectClear(page, dialog.getByRole("button", { name: "Create folder" }), insets);
      // The sheet itself still reaches the bottom of the screen, under the home indicator.
      const sheet = await box(dialog);
      expect(sheet.y).toBeGreaterThanOrEqual(insets.top);
      expect(sheet.y + sheet.height).toBeCloseTo(screen.height, 0);
      expect(await sidewaysOverflow(page)).toBe(0);
    });

    test("the viewer keeps clear of the edges", async ({ page }) => {
      await openFolder(page);
      await createImageProject(page, "notch.png");
      await addNotch(page, insets);
      const panel = page.getByTestId("comments-panel");
      await expectClear(page, page.getByRole("banner"), insets);
      await expectClear(page, page.getByTestId("mode-browse"), insets);
      await expectClear(page, panel.getByRole("button", { name: /comments$/ }), insets);
      const stage = await box(page.getByTestId("canvas-area"));
      expect(stage.x).toBeGreaterThanOrEqual(insets.left);
      // The space under the stage holds the panel's header and the inset, once.
      const sheet = await box(panel);
      expect(stage.y + stage.height).toBeLessThanOrEqual(sheet.y);
      expect(sheet.y - (stage.y + stage.height)).toBeLessThan(40);
      await postComment(page, "Logo is blurry.", { x: 40, y: 40 }, "Ana");
      await hideComments(page);
      await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
      await expectClear(page, page.getByTestId("pin-popover"), insets);
    });

    test.describe("signed out", () => {
      test.use({ storageState: SIGNED_OUT });
      test("sign-in keeps clear of the edges", async ({ page }) => {
        await page.goto("/login");
        await addNotch(page, insets);
        const main = page.locator("main");
        const padding = await main.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
        });
        // The page's own padding where it's more, never the two together.
        expect(padding.map(parseFloat)).toEqual([
          Math.max(32, insets.top),
          Math.max(16, insets.right),
          Math.max(32, insets.bottom),
          Math.max(16, insets.left),
        ]);
      });
    });
  });
}

test.describe("on a phone, scrolling stays where it is", () => {
  test.use({ ...PHONE, viewport: { width: 375, height: 667 } });
  onceOnly();

  test("past a dialog's end, the page under it doesn't move", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    await page.evaluate(() => scrollTo(0, 100));
    await page.getByTestId("app-bar-new-project").click();
    const dialog = page.getByTestId("new-project-dialog");
    await settled(dialog);
    expect(await dialog.evaluate((node) => getComputedStyle(node).overscrollBehaviorY)).toBe(
      "contain",
    );
    const before = await page.evaluate(() => scrollY);
    const { x, y, width, height } = await box(dialog);
    const middle = { x: x + width / 2, y: y + height / 2 };
    await swipe(page, middle, -250);
    await swipe(page, middle, -250);
    expect(await page.evaluate(() => scrollY)).toBe(before);
    await expect(dialog).toBeVisible();
  });

  test("past a pin's popover's end, the design under it doesn't move", async ({ page }) => {
    await openFolder(page);
    await createImageProject(page, "chain.png");
    await postComment(page, "Too long to fit. ".repeat(60), { x: 60, y: 60 }, "Ana");
    await hideComments(page);
    await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
    const popover = page.getByTestId("pin-popover");
    await settled(popover);
    expect(await popover.evaluate((node) => getComputedStyle(node).overscrollBehaviorY)).toBe(
      "contain",
    );
    const stage = page.getByTestId("canvas-area");
    const scrolled = () => stage.evaluate((node) => node.scrollTop);
    const before = await scrolled();
    const { x, y, width, height } = await box(popover);
    const middle = { x: x + width / 2, y: y + height / 2 };
    for (let pull = 0; pull < 4; pull += 1) await swipe(page, middle, -150);
    expect(await scrolled()).toBe(before);
    await expect(popover).toBeVisible();
  });
});

test.describe("on a phone with text at 200%", () => {
  test.use(PHONE);
  onceOnly();

  const LONG = "Autumn campaign photography and retouching";

  async function enlargeText(page: Page): Promise<void> {
    await page.addStyleTag({ content: "html { font-size: 32px; }" });
  }

  /** All of it shows: nothing cut off, on any side. */
  const whole = (target: Locator): Promise<boolean> =>
    target.evaluate(
      (node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1,
    );

  const seed = {
    ...WORKSPACE_SEED,
    folders: WORKSPACE_SEED.folders.map((folder) =>
      folder.id === "client" ? { ...folder, name: LONG } : folder,
    ),
  };

  test("nothing runs off the side, and folder names show whole", async ({ page }) => {
    await seedWorkspace(page, seed, "/folders");
    await enlargeText(page);
    const label = folderCard(page, LONG).getByTestId("folder-label-below");
    await expect(label).toContainText(LONG);
    expect(await whole(label)).toBe(true);
    await expect.poll(() => sidewaysOverflow(page)).toBe(0);
    const { x, width } = await box(page.getByTestId("sort-menu"));
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(375);
    // The header has no room for the counts, so they show whole on the page instead.
    const counts = page.getByRole("list", { name: "Folders summary" });
    await expect(counts).toHaveCount(1);
    await expect(page.locator("main").getByRole("list", { name: "Folders summary" })).toBeVisible();
    await expect(counts.getByRole("listitem")).toHaveText(["3 folders", "6 projects"]);
    expect(await whole(counts)).toBe(true);

    await page.goto("/f/client");
    await enlargeText(page);
    const name = page.getByRole("heading", { level: 1, name: LONG });
    await expect.poll(async () => (await box(name)).height).toBeGreaterThan(40);
    expect(await whole(name)).toBe(true);
    await expect.poll(() => sidewaysOverflow(page)).toBe(0);
  });

  test("the account's email shows whole", async ({ page }) => {
    await page.goto("/account/profile");
    await enlargeText(page);
    const email = page.getByTestId("account-profile").getByText("owner@e2e.test", { exact: true });
    await expect(email).toBeVisible();
    await expect.poll(() => whole(email)).toBe(true);
    await expect.poll(() => sidewaysOverflow(page)).toBe(0);
  });
});

test.describe("on a tablet, text enlarged while the page is open", () => {
  test.use(TABLET);
  onceOnly();

  test("folder names move below the glass, clear of its menu button", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/folders");
    const card = folderCard(page, "Client work");
    await expect(card.getByTestId("glass-folder")).toBeVisible();
    await expect(card.getByTestId("folder-label-below")).toHaveCount(0);
    // The folder is at its widest either way, so only the text's size changes.
    await page.addStyleTag({ content: "html { font-size: 32px; }" });
    await expect(card.getByTestId("folder-label-below")).toContainText("Client work");
  });
});

/** Text at twice its size, as the browser's own setting (which rem media queries follow), or not. */
const ENLARGED = {
  "the browser's text size": async (page: Page) => {
    const browser = await page.context().newCDPSession(page);
    await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  },
  "the page's text size": async (page: Page) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "html { font-size: 32px; }";
        document.head.append(style);
      });
    });
  },
} as const;

/**
 * The words in `scope` that don't show whole: cut by anything around them that clips and
 * doesn't scroll. What's a pixel wide is for screen readers.
 */
function cutWords(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const cut: string[] = [];
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      const range = document.createRange();
      range.selectNodeContents(text);
      const words = range.getBoundingClientRect();
      if (!text.textContent?.trim() || words.width === 0) continue;
      const around: Element[] = [];
      for (let node = text.parentElement; node && root.contains(node); node = node.parentElement)
        around.push(node);
      const hidden = around.some((node) => node.getBoundingClientRect().width <= 1);
      if (hidden) continue;
      const clipped = around.some((node) => {
        const { overflowX } = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return (
          (overflowX === "hidden" || overflowX === "clip") &&
          (words.left < box.left - 1 ||
            words.right > box.right + 1 ||
            words.top < box.top - 1 ||
            words.bottom > box.bottom + 1)
        );
      });
      if (clipped) cut.push(text.textContent);
    }
    return cut;
  });
}

for (const [name, device] of [
  ["a phone", PHONE],
  ["a sideways phone", { ...PHONE, viewport: { width: 844, height: 390 } }],
  ["a tablet", TABLET],
  ["a sideways tablet", SIDEWAYS_TABLET],
] as const) {
  test.describe(`on ${name} with text at 200%`, () => {
    test.use(device);
    onceOnly();

    for (const [by, enlarge] of Object.entries(ENLARGED)) {
      test(`titles, counts and the Overview's cards show whole, by ${by}`, async ({ page }) => {
        const days = 24 * 60 * 60 * 1000;
        const comment = {
          id: "waiting",
          projectId: "nested",
          pageId: "nested-1",
          x: 10,
          y: 10,
          // A long one is only previewed there, whatever the text's size.
          body: "Typo",
          author: "Ada",
          status: "active" as const,
          createdAt: Date.now() - 6 * days,
          updatedAt: Date.now() - 6 * days,
        };
        const empty = { id: "empty", name: "Autumn campaign", parentId: null, createdAt: 9 };
        await enlarge(page);
        await seedWorkspace(page, {
          ...WORKSPACE_SEED,
          folders: [...WORKSPACE_SEED.folders, empty],
          comments: [comment],
        });
        const main = page.locator("main");
        const title = page.getByTestId("app-title");
        const expectWhole = async () => {
          expect(
            await page.evaluate(() => getComputedStyle(document.documentElement).fontSize),
          ).toBe("32px");
          await expect.poll(() => cutWords(main)).toEqual([]);
          await expect.poll(() => sidewaysOverflow(page)).toBe(0);
        };

        await expect(page.getByTestId("recent-row").first()).toBeVisible();
        await expect(title).toHaveText("Overview");
        await expect.poll(() => cutWords(title)).toEqual([]);
        await expectWhole();

        await page.goto("/folders");
        await expect(title).toHaveText("Folders");
        await expect.poll(() => cutWords(title)).toEqual([]);
        const counts = page.getByRole("list", { name: "Folders summary" });
        await expect(counts).toHaveCount(1);
        await expect(counts.getByRole("listitem")).toHaveText(["4 folders", "6 projects"]);
        await expect.poll(() => cutWords(counts)).toEqual([]);

        await page.goto("/f/empty");
        await expect(page.getByRole("heading", { level: 1, name: empty.name })).toBeVisible();
        await expect(main.getByText("Nothing to review yet")).toBeVisible();
        await expectWhole();
      });
    }
  });
}

test.describe("everywhere", () => {
  test("the page is drawn under the screen's edges, and pinching still zooms", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    const content = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(content).toContain("viewport-fit=cover");
    expect(content).not.toMatch(/maximum-scale|minimum-scale|user-scalable/);
  });
});

test.describe("on a desktop", () => {
  test.use(DESKTOP);
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "The same window in every project.");
  });

  test("fields, folders and scrolling are as they were", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/folders");
    // The search field: the size of navigation text.
    await expect.poll(() => fieldSizes(page)).toEqual([15]);
    const card = folderCard(page, "Client work");
    await expect(card).toHaveCSS("margin-top", "0px");
    await expect(page.getByRole("complementary", { name: "Workspace" })).toHaveCSS("top", "16px");
    await expect(page.getByRole("button", { name: "New project" }).first()).toHaveCSS(
      "touch-action",
      "auto",
    );
    await page.goto(`/p/single`);
    await expect(page.getByTestId("canvas-area")).toBeVisible();
    expect(await rootOverscroll(page)).toBe("auto");
    const { x, y } = await box(page.getByRole("banner"));
    expect({ x, y }).toEqual({ x: 16, y: 16 });
  });
});
