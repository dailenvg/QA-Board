import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { seedWorkspace, settled } from "./squint-fixtures";
import { WORKSPACE_SEED } from "./workspace-seed";

function searchInput(page: Page): Locator {
  return page.getByRole("combobox", { name: "Search projects and folders" });
}

/** Nothing in the search has focus. A phone's closed field is unmounted, so ask the page. */
async function expectSearchUnfocused(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="search-input"]:focus')).toHaveCount(0);
}

/** Opens the search the way each screen offers it: the field, or the phone's icon button. */
async function openSearch(page: Page, isMobile: boolean): Promise<Locator> {
  const input = searchInput(page);
  if (isMobile) await page.getByRole("button", { name: "Search projects and folders" }).click();
  else await input.click();
  await expect(input).toBeFocused();
  return input;
}

/**
 * Waits until the seeded Overview listens for keys. The server draws the page, so it shows before
 * then. New from clients gets its count from an effect of the same hydration (`useVisit`), and
 * React runs all of a hydration's effects in one go, so the shortcuts are on by then.
 */
async function overviewListens(page: Page): Promise<void> {
  await expect(page.getByTestId("tile-clients")).toHaveAttribute("data-count", "0");
}

test.beforeEach(async ({ page }) => {
  await page.route("https://example.com/**", (route) => route.abort());
  await seedWorkspace(page, WORKSPACE_SEED);
  await expect(page.getByTestId("overview-hero")).toBeVisible();
});

test("finds a nested project by part of its name, in any case, and Enter opens it", async ({
  page,
  isMobile,
}) => {
  const input = await openSearch(page, isMobile);
  // Before typing, the field is described by the hint the results area shows.
  await expect(input).toHaveAccessibleDescription(
    "Type part of a project or folder name. Search covers every folder.",
  );
  await input.fill("cAMPAIGN ban");
  await expect(input).toHaveAccessibleDescription("");

  // Its name is what it shows (name, then where it sits), then its type.
  const option = page.getByRole("option", {
    name: /^Spring Campaign Banner\s*Client work › Q4 › Launch\s*,\s*Image$/,
  });
  await expect(option).toBeVisible();
  await expect(option).toContainText("Client work › Q4 › Launch");
  await expect(option.locator("mark")).toHaveText("Campaign Ban");
  // A real link: middle-click and "Open in new tab" work.
  await expect(option).toHaveAttribute("href", /\/p\/nested$/);
  await expect(option).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    (await option.getAttribute("id")) ?? "",
  );
  await expect(page.getByTestId("search-status")).toHaveText("1 result found");

  await settled(page.getByTestId("search-popup"));
  const axe = await new AxeBuilder({ page }).include('[role="search"]').analyze();
  expect(axe.violations.map(({ id, nodes }) => ({ id, nodes: nodes.length }))).toEqual([]);

  await input.press("Enter");
  await expect(page).toHaveURL(/\/p\/nested$/);
});

test("arrow keys move through folders, then projects; Enter opens a folder", async ({
  page,
  isMobile,
}) => {
  const input = await openSearch(page, isMobile);
  await input.fill("u");
  const popup = page.getByTestId("search-popup");
  await expect(popup.getByRole("group", { name: "Folders" })).toBeVisible();
  await expect(popup.getByRole("group", { name: "Projects" })).toBeVisible();
  const options = popup.getByRole("option");
  const selected = popup.getByRole("option", { selected: true });

  // Folders, then projects, each A to Z ("u" starts none of these names).
  await expect(options).toHaveText([/^Café menus/, /^Launch/, /^Mockups/, /^Résumé review/]);
  await expect(selected).toHaveText(/^Café menus/);
  await input.press("ArrowDown");
  await expect(selected).toHaveText(/^Launch/);
  await input.press("ArrowUp");
  await expect(selected).toHaveText(/^Café menus/);
  // Both ends wrap around.
  await input.press("ArrowUp");
  await expect(selected).toHaveText(/^Résumé review/);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(selected).toHaveText(/^Launch/);
  await expect(selected).toHaveAccessibleName(/^Launch\s*Client work › Q4\s*,\s*Folder$/);

  await input.press("Enter");
  await expect(page).toHaveURL(/\/f\/launch$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Launch");
  // The search stays on the folder page, cleared.
  if (!isMobile) await expect(searchInput(page)).toHaveValue("");
});

test("no match shows an empty state; Escape clears, then leaves", async ({ page, isMobile }) => {
  const input = await openSearch(page, isMobile);
  await input.fill("zzz");
  await expect(page.getByTestId("search-empty")).toContainText(
    "No project or folder matches “zzz”",
  );
  await expect(page.getByTestId("search-status")).toHaveText("No results");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);

  await input.press("Escape");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expectSearchUnfocused(page);
  await expect(page.getByTestId("search-popup")).toHaveCount(0);
});

test("/ and Ctrl+K focus the search, but not while typing elsewhere or in a dialog", async ({
  page,
}) => {
  const input = searchInput(page);
  await overviewListens(page);
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  // Typed into the field, "/" is just a character.
  await page.keyboard.press("/");
  await expect(input).toHaveValue("/");
  await input.press("Escape");
  await input.press("Escape");
  await expectSearchUnfocused(page);

  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await input.press("Escape");

  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("/");
  await expectSearchUnfocused(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("the account settings have no search, and / and Ctrl+K pass them by", async ({
  page,
  isMobile,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto("/account/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
  await expect(page.getByRole("search")).toHaveCount(0);
  // No toolbar either: the page opens on its heading.
  await expect(page.getByTestId("workspace-toolbar")).toHaveCount(0);
  if (isMobile) {
    const header = page.getByTestId("sidebar-header");
    await expect(
      header.getByRole("button", { name: /^Switch to (dark|light) theme$/ }),
    ).toBeVisible();
  }
  // Its first card fades in only once the page has hydrated: before that, any key would pass by.
  await settled(page.getByTestId("name-settings"));
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await expectSearchUnfocused(page);
  expect(errors).toEqual([]);

  // Back on the Overview, search and its shortcuts are there again.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByTestId("overview-hero")).toBeVisible();
  await overviewListens(page);
  await page.keyboard.press("/");
  await expect(searchInput(page)).toBeFocused();
});

test("on a phone, search is an icon button at the top that opens the field across its row", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phones only.");
  const toggle = page.getByRole("button", { name: "Search projects and folders" });
  const input = searchInput(page);
  const header = page.getByTestId("sidebar-header");
  await expect(toggle).toBeVisible();
  await expect(input).toBeHidden();
  const box = await toggle.boundingBox();
  expect(box && box.width >= 44 && box.height >= 44).toBe(true);
  // Top right: in the sidebar's header, above everything else in the stacked layout.
  await expect(header.getByRole("search")).toHaveCount(1);
  const newProject = await page.getByTestId("new-project").boundingBox();
  expect(box && newProject && box.y + box.height <= newProject.y).toBe(true);

  await toggle.click();
  await expect(input).toBeFocused();
  const row = await header.boundingBox();
  // Polled: the field grows in from the button's corner.
  await expect
    .poll(async () => Math.round((await input.boundingBox())?.width ?? 0))
    .toBe(Math.round(row?.width ?? -1));
  // What the open field covers is out of reach, not just out of sight.
  await expect(
    page.getByRole("button", { name: /^Switch to (dark|light) theme$/ }).filter({ visible: true }),
  ).toHaveCount(0);

  await input.press("Escape");
  await expect(input).toBeHidden();
  await expect(toggle).toBeFocused();

  // Phones have no Escape key: the field's close button leaves too.
  await toggle.click();
  await expect(input).toBeFocused();
  await page.getByTestId("search-close").click();
  await expect(input).toBeHidden();
  await expect(toggle).toBeFocused();
});

test("a query in progress survives the search moving between the page and the sidebar", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Resizes a desktop window across the breakpoints.");
  const input = searchInput(page);
  await input.fill("campaign");
  // A click outside closes the results (they lie over the top left of the page, so: the sidebar,
  // in its padding).
  await page
    .getByRole("complementary", { name: "Workspace" })
    .click({ position: { x: 4, y: 200 } });
  await expect(page.getByTestId("search-popup")).toHaveCount(0);

  // Below lg the search moves into the sidebar's header (a remount), query and all.
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.getByTestId("sidebar-header").getByRole("search")).toHaveCount(1);
  await expect(input).toHaveValue("campaign");

  // On a phone's width it opens with the query showing, not folded into the icon button.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(input).toHaveValue("campaign");
  await input.click();
  await expect(page.getByRole("option", { name: /^Spring Campaign Banner/ })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator("main").getByRole("search")).toHaveCount(1);
  await expect(input).toHaveValue("campaign");
});

test("the result count is announced once typing pauses, not on every keystroke", async ({
  page,
  isMobile,
}) => {
  const input = await openSearch(page, isMobile);
  const status = page.getByTestId("search-status");
  // Every change the live region makes, in order.
  await status.evaluate((node) => {
    const said: string[] = [];
    Reflect.set(window, "searchSaid", said);
    new MutationObserver(() => said.push(node.textContent ?? "")).observe(node, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  // "c" and "ca" match more than "cam" does, so announcing each would say three counts.
  await input.pressSequentially("cam", { delay: 50 });
  await expect(page.getByRole("option", { name: /^Spring Campaign Banner/ })).toBeVisible();
  await expect(status).toHaveText("1 result found");
  expect(await page.evaluate(() => Reflect.get(window, "searchSaid") as string[])).toEqual([
    "1 result found",
  ]);
});

test("Cmd/Ctrl+Enter opens the active result in a new tab and keeps the search", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A keyboard shortcut.");
  const input = await openSearch(page, isMobile);
  await input.fill("campaign ban");
  await expect(page.getByRole("option", { selected: true })).toHaveText(/^Spring Campaign Banner/);
  const [opened] = await Promise.all([
    page.context().waitForEvent("page"),
    input.press("ControlOrMeta+Enter"),
  ]);
  await expect(opened).toHaveURL(/\/p\/nested$/);
  await opened.close();
  await expect(page).toHaveURL(/\/$/);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("campaign ban");
});

test("on a short phone screen, the results end above the bottom edge", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phones only.");
  // Like a phone with its keyboard up: CSS's 70dvh alone would run past the bottom here.
  await page.setViewportSize({ width: 412, height: 220 });
  const input = await openSearch(page, isMobile);
  await input.fill("e");
  const popup = page.getByTestId("search-popup");
  await settled(popup);
  const box = await popup.boundingBox();
  expect(box && box.y + box.height <= 220).toBe(true);
  // It scrolls instead: the last result is still reachable.
  await input.press("ArrowUp");
  await expect(page.getByRole("option", { selected: true })).toBeInViewport();
});
