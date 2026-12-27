import AxeBuilder from "@axe-core/playwright";
import { devices, type Locator, type Page } from "@playwright/test";
import { expect, test } from "./test";
import {
  accountCard,
  DEFAULT_FOLDER,
  folderCard,
  navLink,
  newProjectButton,
  openAccountMenu,
  openOverview,
  seedWorkspace,
  settled,
  workspaceNav,
  folderMenu,
} from "./squint-fixtures";
import { WORKSPACE_SEED } from "./workspace-seed";

/*
 * The app layout: phones and tablets get a header on top and a bar at the bottom where desktop
 * has the sidebar and toolbar. Sizes are set here, so both projects check the same ones.
 */

/** An iPad held sideways: wide enough for desktop, but a finger and no hover. */
const TOUCH = { userAgent: devices["iPad (gen 7)"].userAgent, hasTouch: true, isMobile: true };

const header = (page: Page): Locator => page.getByTestId("app-header");
const bar = (page: Page): Locator => page.getByTestId("app-bar");
const sidebar = (page: Page): Locator => page.getByRole("complementary", { name: "Workspace" });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

/** The header at the top and the bar at the bottom of the screen, and nothing of the sidebar. */
async function expectAppLayout(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await expect(sidebar(page)).toHaveCount(0);
  await expect(page.getByTestId("workspace-toolbar")).toBeHidden();
  expect((await box(header(page))).y).toBe(0);
  const list = await box(bar(page).getByRole("list"));
  expect(list.y + list.height).toBeLessThanOrEqual(height);
  expect(list.y + list.height).toBeGreaterThan(height - 40);
  // Centred, and never wider than it reads well.
  expect(list.width).toBeLessThanOrEqual(448);
  expect(list.x + list.width / 2).toBeCloseTo(width / 2, 0);
  const items = bar(page).locator("a, button");
  // Icons only, each with its name.
  await expect(items).toHaveText(["", "", "", ""]);
  for (const [index, name] of ["Overview", "Folders", "New project", "Account"].entries())
    await expect(items.nth(index)).toHaveAccessibleName(name);
  for (const item of await items.all()) {
    const { width: w, height: h } = await box(item);
    expect(Math.min(w, h)).toBeGreaterThanOrEqual(44);
  }
  // Nothing scrolls sideways.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
}

async function expectDesktopLayout(page: Page): Promise<void> {
  await expect(sidebar(page)).toBeVisible();
  await expect(page.getByTestId("workspace-toolbar")).toBeVisible();
  await expect(header(page)).toBeHidden();
  await expect(bar(page)).toBeHidden();
}

/** Whether every `target` ends above the bar's top edge. */
async function clearOfBar(page: Page, target: Locator): Promise<boolean> {
  const [own, edge] = await Promise.all([box(target), box(bar(page).getByRole("list"))]);
  return own.y + own.height <= edge.y;
}

async function expectNoViolations(page: Page): Promise<void> {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(
    axe.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

test.describe("which layout", () => {
  for (const [name, viewport] of [
    ["a phone", { width: 375, height: 812 }],
    ["an upright tablet", { width: 768, height: 1024 }],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport });
      test(`${name} has the header and the bar`, async ({ page }) => {
        await seedWorkspace(page, WORKSPACE_SEED);
        await expect(page.getByTestId("overview-bento")).toBeVisible();
        await expectAppLayout(page);
        // One search: an icon on a phone, the field from a tablet up.
        await expect(page.getByRole("search")).toHaveCount(1);
        const field = header(page).getByRole("combobox");
        if (viewport.width < 640) await expect(field).toHaveCount(0);
        else await expect(field).toBeVisible();
      });
    });
  }

  for (const [name, viewport] of [
    ["a tablet held sideways", { width: 1180, height: 820 }],
    ["the largest iPad Pro held sideways", { width: 1366, height: 1024 }],
  ] as const) {
    test.describe(name, () => {
      test.use({ ...TOUCH, viewport });
      test(`${name} has them too, its Overview ending above the bar`, async ({ page }) => {
        await seedWorkspace(page, WORKSPACE_SEED);
        await expect(page.getByTestId("overview-bento")).toBeVisible();
        await expectAppLayout(page);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await expect.poll(() => clearOfBar(page, page.getByTestId("overview-bento"))).toBe(true);
      });
    });
  }

  test.describe("a laptop's window", () => {
    test.use({ viewport: { width: 1100, height: 800 }, hasTouch: false, isMobile: false });
    test("a 1100px window with a mouse keeps the sidebar; under 1024px it gets the bar", async ({
      page,
    }) => {
      await seedWorkspace(page, WORKSPACE_SEED);
      await expectDesktopLayout(page);
      await page.setViewportSize({ width: 1024, height: 800 });
      await expectDesktopLayout(page);
      await page.setViewportSize({ width: 1023, height: 800 });
      await expect(bar(page)).toBeVisible();
      await expectAppLayout(page);
    });
  });
});

/** Where an element is laid out, whatever its entrance is doing (transforms don't count). */
function layoutPosition(locator: Locator): Promise<{ x: number; y: number }> {
  return locator.evaluate((element: HTMLElement) => {
    let [x, y] = [0, 0];
    for (let at: Element | null = element; at instanceof HTMLElement; at = at.offsetParent) {
      x += at.offsetLeft;
      y += at.offsetTop;
    }
    return { x, y };
  });
}

test.describe("a folder's page on desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("nothing moves and focus stays while the page hydrates", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/chunks/**", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/f/client", { waitUntil: "commit" });

    const parts = {
      menu: folderMenu(page),
      share: page.getByTestId("folder-share-button"),
      chips: page.getByRole("list", { name: "Folder summary" }),
      filter: page.getByRole("radiogroup", { name: "Filter by status" }),
      content: page.getByRole("heading", { name: "Subfolders" }),
    };
    const positions = async () => {
      const entries = Object.entries(parts).map(
        async ([name, part]) => [name, await layoutPosition(part)] as const,
      );
      return Object.fromEntries(await Promise.all(entries));
    };
    await expect(parts.content).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    const served = await positions();
    await parts.menu.focus();
    await expect(parts.menu).toBeFocused();
    // The search's place is still a skeleton: the page hasn't hydrated.
    await expect(page.getByTestId("search-input")).toHaveCount(0);

    release();
    await expect(page.getByTestId("search-input")).toBeVisible();
    expect.soft(await positions()).toEqual(served);
    await expect.soft(parts.menu).toBeFocused();
    await parts.menu.focus();
    await page.keyboard.press("Tab");
    await expect(parts.share).toBeFocused();
  });

  test("a dialog from the folder's menu gives focus back to the menu", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await expectMenuFocusReturn(page);

    // The window became the app layout meanwhile: that button is hidden, so the page's heading.
    await folderMenu(page).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.setViewportSize({ width: 800, height: 800 });
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  });
});

/** Rename and Move, cancelled: focus is back on the ⋯ button that shows. */
async function expectMenuFocusReturn(page: Page): Promise<void> {
  for (const item of ["Rename", /^Move/]) {
    await folderMenu(page).click();
    await page.getByRole("menuitem", { name: item }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(folderMenu(page)).toBeFocused();
  }
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("the bar and the header say where you are, and one heading names each page", async ({
    page,
  }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    const expectPlace = async (
      place: "Overview" | "Folders" | "Account",
      current: "page" | "true",
      title: string,
      heading: string,
    ) => {
      await expect(navLink(page, place)).toHaveAttribute("aria-current", current);
      await expect(bar(page).locator("[aria-current]")).toHaveCount(1);
      await expect(page.getByTestId("app-title")).toHaveText(title);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    };
    await expectPlace("Overview", "page", "Overview", "Your projects at a glance");
    await expect(page.getByTestId("app-back")).toHaveCount(0);

    await navLink(page, "Folders").click();
    await expect(page).toHaveURL(/\/folders$/);
    await expectPlace("Folders", "page", "Folders", "Folders");
    // The counts sit right under the page's name, in the header.
    const summary = header(page).getByRole("list", { name: "Folders summary" });
    await expect(summary.getByRole("listitem")).toHaveText(["3 folders", "6 projects"]);
    const title = await box(page.getByTestId("app-title"));
    const counts = await box(summary);
    expect(counts.x).toBe(title.x);
    expect(counts.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
    const top = await box(header(page));
    expect(counts.y + counts.height).toBeLessThanOrEqual(top.y + top.height);

    // Down through the cards, then back up a folder at a time.
    await folderCard(page, "Client work").getByTestId("folder-link").click();
    await expectPlace("Folders", "true", "Client work", "Client work");
    await folderCard(page, "Q4").getByTestId("folder-link").click();
    await expectPlace("Folders", "true", "Q4", "Q4");
    await page.getByRole("link", { name: "Back to Client work" }).click();
    await expectPlace("Folders", "true", "Client work", "Client work");
    await page.getByRole("link", { name: "Back to Folders" }).click();
    await expect(page).toHaveURL(/\/folders$/);
    await expectPlace("Folders", "page", "Folders", "Folders");

    await navLink(page, "Account").click();
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expectPlace("Account", "page", "Account", "Account");
    await page.goto("/account/members");
    await expectPlace("Account", "page", "Account", "Account");
  });

  test("New project opens as a sheet over the bar, on the open folder", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await newProjectButton(page).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await expect(dialog.getByRole("combobox", { name: "Folder", exact: true })).toHaveText(
      "Client work",
    );
    // What's on top at the bar's middle is the dialog or its scrim.
    const list = await box(bar(page).getByRole("list"));
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-testid="app-bar"]') === null,
        [list.x + list.width / 2, list.y + list.height / 2],
      ),
    ).toBe(true);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(newProjectButton(page)).toBeFocused();
  });

  for (const [name, viewport] of [
    ["a phone", { width: 375, height: 812 }],
    ["a tablet", { width: 768, height: 1024 }],
  ] as const) {
    test(`on ${name}, New project is flat against the bottom and centered`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedWorkspace(page, WORKSPACE_SEED);
      await newProjectButton(page).click();
      const sheet = page.getByTestId("new-project-dialog");
      await settled(sheet);
      const { x, y, width, height } = await box(sheet);
      expect(y + height).toBeCloseTo(viewport.height, 0);
      expect(x + width / 2).toBeCloseTo(viewport.width / 2, 0);
      if (viewport.width < 512) expect(width).toBe(viewport.width);
    });
  }

  test("on a desktop, New project stays a dialog in the middle", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedWorkspace(page, WORKSPACE_SEED);
    test.skip(await bar(page).isVisible(), "A touch screen this wide has the app layout.");
    await newProjectButton(page).click();
    const dialog = page.getByTestId("new-project-dialog");
    await settled(dialog);
    const { y, height } = await box(dialog);
    expect(y + height / 2).toBeCloseTo(400, 0);
  });

  test("the open place's icon is filled, the others' are lines", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    const shape = (name: "Overview" | "Folders") =>
      navLink(page, name).locator("svg path").first().getAttribute("d");
    const [filled, line] = [await shape("Overview"), await shape("Folders")];
    await navLink(page, "Folders").click();
    await expect(navLink(page, "Folders")).toHaveAttribute("aria-current", "page");
    expect(await shape("Overview")).not.toBe(filled);
    expect(await shape("Folders")).not.toBe(line);
  });

  for (const width of [320, 375]) {
    test(`at ${width}px folders sit two to a row`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await seedWorkspace(page, WORKSPACE_SEED, "/folders");
      const cards = page.getByTestId("folder-card");
      await settled(cards.nth(1));
      // They rise into place one after the other.
      await expect
        .poll(async () => Math.abs((await box(cards.nth(1))).y - (await box(cards.nth(0))).y))
        .toBeLessThan(0.5);
      const [first, second] = [await box(cards.nth(0)), await box(cards.nth(1))];
      expect(second.x).toBeGreaterThanOrEqual(first.x + first.width);
      expect(second.x + second.width).toBeLessThanOrEqual(width);
    });
  }

  test("New folder makes a top-level one on Folders, and one inside on a folder's page", async ({
    page,
  }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/folders");
    const name = async (title: string, folder: string) => {
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await dialog.getByLabel("Folder name").fill(folder);
      await dialog.getByRole("button", { name: "Create folder" }).click();
      await expect(page.getByTestId("app-title")).toHaveText(folder);
    };
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    await name("New folder", "Alpha");
    await page.getByRole("button", { name: "New folder in Alpha" }).click();
    await name("New folder in Alpha", "Beta");
    await expect(page.getByRole("link", { name: "Back to Alpha" })).toBeVisible();
  });

  test("a folder's summary and actions share one row, in Tab order", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    const row = [
      page.getByRole("list", { name: "Folder summary" }),
      page.getByTestId("page-new-folder"),
      page.getByTestId("folder-share-button"),
      folderMenu(page),
    ];
    await expect(row[0]!).toBeVisible();
    const boxes = await Promise.all(row.map(box));
    const middle = boxes[1]!.y + boxes[1]!.height / 2;
    boxes.forEach((own, index) => {
      expect(own.y).toBeLessThan(middle);
      expect(own.y + own.height).toBeGreaterThan(middle);
      const before = boxes[index - 1];
      if (before) {
        expect(own.x).toBeGreaterThanOrEqual(before.x + before.width);
        expect(Math.min(own.width, own.height)).toBeGreaterThanOrEqual(44);
      }
    });
    await row[1]!.focus();
    await page.keyboard.press("Tab");
    await expect(row[2]!).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(row[3]!).toBeFocused();
  });

  test("a dialog from the folder's menu gives focus back to the menu", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await expectMenuFocusReturn(page);
  });

  test("with text at 200% the page's name still shows whole", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    // The browser's own font size, which media queries in rem follow too.
    const browser = await page.context().newCDPSession(page);
    await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
    const title = page.getByTestId("app-title");
    for (const [path, name] of [
      ["/", "Overview"],
      ["/folders", "Folders"],
      ["/account/profile", "Account"],
    ] as const) {
      await page.goto(path);
      await expect(title).toHaveText(name);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
        "32px",
      );
      const hidden = await title.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect.soft(hidden, `${name} is cut`).toBeLessThanOrEqual(0);
    }
  });

  test("at 320px the bar keeps its height", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedWorkspace(page, WORKSPACE_SEED, "/f/client");
    await expectAppLayout(page);
    expect((await box(bar(page).getByRole("list"))).height).toBe(64);
  });

  test("folders stay in reach before there are any projects", async ({ page }) => {
    await seedWorkspace(
      page,
      { ...WORKSPACE_SEED, projects: [], comments: [], snapshots: [] },
      "/folders",
    );
    await expect(page.getByTestId("overview-empty")).toBeVisible();
    await folderCard(page, "Client work").getByTestId("folder-link").click();
    await expect(page).toHaveURL(/\/f\/client$/);
  });

  test("Account has who's signed in, dark mode and Sign out, on screen", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED);
    await openAccountMenu(page);
    await expect(page).toHaveURL(/\/account\/profile$/);
    await expect(accountCard(page).getByTestId("company-badge")).toBeVisible();
    await expect(page.getByTestId("sign-out")).toBeInViewport({ ratio: 1 });
    await page.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("the viewer has no bar", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/p/combined");
    await expect(page.getByTestId("mode-comment")).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await expect(header(page)).toHaveCount(0);
  });

  test("a toast sits above the bar", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, `/f/${DEFAULT_FOLDER.id}`);
    const card = page.getByTestId("project-card").filter({ hasText: "Hero shot" });
    await card.getByTestId("project-menu").click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const toast = page.getByTestId("toast");
    await expect(toast).toContainText("Archived Hero shot");
    await settled(toast);
    expect(await clearOfBar(page, toast)).toBe(true);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(card).toBeVisible();
  });

  test("the review widget's toolbar sits above the bar", async ({ page }) => {
    await seedWorkspace(page, WORKSPACE_SEED, "/?review=e2e-token");
    const toolbar = page.locator(".pp-toolbar");
    await expect(toolbar).toBeVisible();
    await expect.poll(() => clearOfBar(page, toolbar)).toBe(true);
  });

  test("the page's end, a focused control and a menu all stay clear of the bar", async ({
    page,
  }) => {
    await seedWorkspace(page, WORKSPACE_SEED, `/f/${DEFAULT_FOLDER.id}`);
    const cards = page.getByTestId("project-card");
    await expect(cards).toHaveCount(4);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => clearOfBar(page, cards.last())).toBe(true);

    // Tabbing down the page never leaves focus under the header or the bar.
    await page.evaluate(() => scrollTo(0, 0));
    await page.getByTestId("sort-menu").focus();
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      const focused = page.locator("main :focus");
      await expect(focused).toHaveCount(1);
      const top = await box(header(page));
      await expect.poll(() => clearOfBar(page, focused)).toBe(true);
      expect((await box(focused)).y).toBeGreaterThanOrEqual(top.y + top.height);
    }

    // A menu opens below the header and lies over the bar: each item can be tapped.
    await page.evaluate(() => scrollTo(0, 0));
    const trigger = cards.first().getByTestId("project-menu");
    const list = await box(bar(page).getByRole("list"));
    const at = await box(trigger);
    await page.evaluate((by) => scrollBy(0, by), at.y + at.height - (list.y - 120));
    await trigger.click();
    const items = page.getByRole("menuitem");
    await settled(items.first());
    for (const item of await items.all()) {
      await item.scrollIntoViewIfNeeded();
      expect(
        await item.evaluate((node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
      ).toBe(true);
    }
  });

  test("the tint glides between places, and jumps with reduced motion", async ({ page }) => {
    /** Where the tint has been, sampled each frame from the tap until it's on Account. */
    const travel = async () => {
      await openOverview(page);
      await page.evaluate(() => {
        const seen = new Set<number>();
        Reflect.set(window, "tintAt", seen);
        const sample = () => {
          const tint = document.querySelector('[data-testid="app-bar"] [aria-current] > span');
          if (tint) seen.add(Math.round(tint.getBoundingClientRect().x));
          requestAnimationFrame(sample);
        };
        sample();
      });
      await navLink(page, "Folders").click();
      await expect(navLink(page, "Folders")).toHaveAttribute("aria-current", "page");
      await page.waitForTimeout(600);
      return page.evaluate(() => (Reflect.get(window, "tintAt") as Set<number>).size);
    };
    expect(await travel()).toBeGreaterThan(3);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await travel()).toBeLessThanOrEqual(2);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`every page passes axe, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((value) => localStorage.setItem("squint:theme", value), theme);
      await seedWorkspace(page, WORKSPACE_SEED);
      for (const path of ["/", "/folders", "/f/client", "/account/profile"]) {
        await page.goto(path);
        await expect(workspaceNav(page)).toBeVisible();
        await settled(page.getByRole("main").locator("> *").first());
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await page.waitForTimeout(600);
        await expectNoViolations(page);
      }
    });
  }
});
