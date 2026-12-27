import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import {
  addDefaultFolder,
  DEFAULT_FOLDER,
  OVERVIEW_HEADLINE,
  folderCard,
  mockFrameCheck,
  navLink,
  newProjectButton,
  openOverview,
  seedWorkspace,
  sheetLift,
  openNewTopLevelFolder,
} from "./squint-fixtures";
import type { Project, ProjectSource, SquintData } from "../lib/store/types";
import { WORKSPACE_SEED } from "./workspace-seed";

const overviewLink = (page: Page): Locator => navLink(page, "Overview");
const foldersLink = (page: Page): Locator => navLink(page, "Folders");

/** Creates a website project through the New project dialog, which stays on Folders. */
async function addUrlProject(page: Page, url: string, name: string): Promise<void> {
  await newProjectButton(page).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Website address").fill(url);
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByTestId("create-project").click();
  await expect(dialog).toHaveCount(0);
}

async function addFolder(page: Page, name: string): Promise<void> {
  await openNewTopLevelFolder(page);
  const dialog = page.getByRole("dialog", { name: "New folder" });
  await dialog.getByLabel("Folder name").fill(name);
  await dialog.getByRole("button", { name: "Create folder" }).click();
  await expect(page).toHaveURL(/\/f\/[^/]+$/);
  await foldersLink(page).click();
  await expect(foldersLink(page)).toHaveAttribute("aria-current", "page");
}

test.beforeEach(async ({ page }) => {
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: "https://example.com/",
    status: 200,
  });
});

/** Folders with DEFAULT_FOLDER in place, so New project files into it. */
async function openFoldersWithFolder(page: Page): Promise<void> {
  await addDefaultFolder(page);
  await page.goto("/folders");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Folders");
}

test("a first visit shows the welcome, with no folders: the first step is creating one", async ({
  page,
  isMobile,
}) => {
  await openOverview(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(OVERVIEW_HEADLINE.empty);
  await expect(page.getByTestId("overview-empty")).toBeVisible();
  await expect(page.getByTestId("folder-card")).toHaveCount(0);
  await expect(overviewLink(page)).toHaveAttribute("aria-current", "page");
  // The folder list stays closed on the Overview until its arrow opens it (desktop only).
  await expect(page.getByTestId("folder-tree-empty")).toHaveCount(0);
  if (!isMobile) {
    await page.getByTestId("folders-toggle").click();
    await expect(page.getByTestId("folder-tree-empty")).toHaveText(
      "No folders yet. Use the folder-plus button above.",
    );
  }

  const action = page.getByTestId("overview-empty-action");
  await expect(action).toHaveText("Create your first folder");
  await action.click();
  const folderDialog = page.getByRole("dialog", { name: "New folder" });
  await folderDialog.getByLabel("Folder name").fill("Client work");
  await folderDialog.getByRole("button", { name: "Create folder" }).click();
  await expect(page).toHaveURL(/\/f\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Client work");

  // A folder but no projects yet: the next step is the first project, filed in that folder.
  await overviewLink(page).click();
  await expect(action).toHaveText("Add your first project");
  await action.click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog.getByRole("combobox", { name: "Folder", exact: true })).toHaveText(
    "Client work",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("New project with no folders asks to name the first folder, then files the project there", async ({
  page,
}) => {
  await openOverview(page);
  await newProjectButton(page).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog.getByRole("combobox", { name: "Folder", exact: true })).toHaveText(
    "New folder…",
  );
  await expect(dialog.getByLabel("Website address")).toBeFocused();
  await expect(dialog.getByText("Name the new folder.")).toHaveCount(0);
  await dialog.getByLabel("Website address").fill("example.com");
  await dialog.getByTestId("create-project").click();
  await expect(dialog.getByText("Name the new folder.")).toBeVisible();

  await dialog.getByLabel("Name your first folder").fill("Client work");
  await dialog.getByTestId("create-project").click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("overview-bento")).toBeVisible();
  await foldersLink(page).click();
  const card = folderCard(page, "Client work");
  await expect(card.locator(".gf-meta")).toHaveText("1 project");
});

test("creating a project on Folders stays there and drops it into its folder", async ({ page }) => {
  await openFoldersWithFolder(page);
  await addUrlProject(page, "example.com", "Homepage");

  await expect(page).toHaveURL(/\/folders$/);
  await expect(page.getByTestId("toast")).toContainText("Added Homepage to My projects");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Folders");
  const card = folderCard(page, DEFAULT_FOLDER.name);
  await expect(card.locator(".gf-meta")).toHaveText("1 project");
  // A preview of the project in the pocket, not a link of its own: the folder is the one link.
  await expect(card.getByTestId("folder-sheet").filter({ hasText: "Homepage" })).toHaveCount(1);
  await expect(card.getByRole("link")).toHaveCount(1);
  await expect(card.locator(".gf-front.gf-bump")).toHaveCount(0);
  // One folder has no order to choose.
  await expect(page.getByTestId("sort-menu")).toHaveCount(0);

  // A project added while its folder is on screen drops in, and the pocket gives under it.
  await addUrlProject(page, "example.com/pricing", "Pricing");
  await expect(card.locator(".gf-meta")).toHaveText("2 projects");
  await expect(card.locator(".gf-front.gf-bump")).toHaveCount(1);
});

test("a folder is one link to its page, with its menu as the only button", async ({
  page,
  isMobile,
}) => {
  await openFoldersWithFolder(page);
  await addUrlProject(page, "example.com", "Homepage");
  const card = folderCard(page, DEFAULT_FOLDER.name);

  const folderLink = card.getByRole("link", { name: "Open My projects, 1 project" });
  await expect(folderLink).toHaveAttribute("href", `/f/${DEFAULT_FOLDER.id}`);
  await expect(folderLink).not.toHaveAttribute("aria-expanded");
  await expect(card.getByRole("link", { name: /View all/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: /New project/ })).toHaveCount(0);
  // The menu is the card's only button; the label is printed on the folder's link.
  await expect(card.getByRole("button")).toHaveCount(1);
  const label = card.locator(".gf-label");
  await expect(label).toHaveAttribute("aria-hidden", "true");
  // On a phone the "Added" toast can sit over the label; let it go first.
  // It waits while hovered, and the dialog's button left the mouse right where it appears.
  await page.mouse.move(0, 0);
  await expect(page.getByTestId("toast")).toHaveCount(0, { timeout: 10_000 });
  await label.scrollIntoViewIfNeeded();
  await expect(card.getByTestId("glass-folder")).toHaveAttribute("data-entered");

  const box = await label.boundingBox();
  if (!box) throw new Error("The folder's label has no box.");
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // A tap or a click on the label lands on the folder's link underneath it.
  if (isMobile) await page.touchscreen.tap(center.x, center.y);
  else await page.mouse.click(center.x, center.y);
  await expect(page).toHaveURL(new RegExp(`/f/${DEFAULT_FOLDER.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(DEFAULT_FOLDER.name);
  await expect(page.getByTestId("project-card")).toHaveCount(1);
  if (!isMobile) {
    await expect(page.getByRole("treeitem", { name: /^My projects/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  await expect(overviewLink(page)).not.toHaveAttribute("aria-current", "page");
  // Folders stays marked as the section; on desktop the folder's row holds the tint.
  await expect(foldersLink(page)).toHaveAttribute("aria-current", "true");

  await page.goBack();
  await folderCard(page, DEFAULT_FOLDER.name)
    .getByRole("link", { name: /^Open My projects/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/f/${DEFAULT_FOLDER.id}$`));
});

test("hovering a folder fans its projects out, and a click on one opens the folder", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Touch has no hover: a tap follows the folder's link.");
  await openFoldersWithFolder(page);
  await addUrlProject(page, "example.com", "Homepage");
  const card = folderCard(page, DEFAULT_FOLDER.name);
  const sheet = card.getByTestId("folder-sheet").filter({ hasText: "Homepage" });

  await page.mouse.move(0, 0);
  await expect.poll(() => sheetLift(sheet)).toBeGreaterThan(0);
  await card.getByTestId("glass-folder").hover({ position: { x: 20, y: 200 } });
  await expect.poll(() => sheetLift(sheet)).toBeLessThan(-40);

  await sheet.click({ position: { x: 48, y: 12 } });
  await expect(page).toHaveURL(new RegExp(`/f/${DEFAULT_FOLDER.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(DEFAULT_FOLDER.name);
});

test("Tab moves from the folder straight to its menu; focus fans the projects out", async ({
  page,
  isMobile,
}) => {
  await openFoldersWithFolder(page);
  // The server draws the page, so it shows before it listens for "n". A story plays once an effect
  // of the same hydration (`useInView`) has seen it on screen, and React runs all of a hydration's
  // effects in one go, so the shortcut is on by then.
  const story = page.getByTestId("welcome-story").first();
  await story.scrollIntoViewIfNeeded();
  await expect(story).toHaveAttribute("data-playing", "true");
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Website address").fill("example.com");
  await dialog.getByLabel("Project name").fill("Keyboard check");
  await dialog.getByTestId("create-project").click();
  await expect(dialog).toHaveCount(0);

  const card = folderCard(page, DEFAULT_FOLDER.name);
  const folderLink = card.getByRole("link", { name: /^Open My projects/ });
  const sheet = card.getByTestId("folder-sheet").filter({ hasText: "Keyboard check" });
  // The sheet is a preview: the folder's link is the card's only way in.
  await expect(card.getByRole("link")).toHaveCount(1);
  const menu = card.getByTestId("folder-card-menu");
  // Reached by keyboard, so focus is visible (a programmatic focus after clicks isn't).
  await menu.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(folderLink).toBeFocused();
  // Touch screens never fan; elsewhere keyboard focus on the folder fans its projects out.
  if (!isMobile) await expect.poll(() => sheetLift(sheet)).toBeLessThan(-40);
  await page.keyboard.press("Tab");
  await expect(menu).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(folderLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/f/${DEFAULT_FOLDER.id}$`));
});

test("sorting the folders reorders them and is remembered after a reload", async ({ page }) => {
  // My projects holds four projects; Client work (one, two folders down) and Café menus (one)
  // were each updated after them, Café menus last.
  await seedWorkspace(page, WORKSPACE_SEED, "/folders");
  const titles = page.getByTestId("folder-card").locator(".gf-title");
  const trigger = page.getByTestId("sort-menu");

  await expect(trigger).toHaveAccessibleName("Sort: Last updated, Newest first");
  await expect(titles).toHaveText(["Café menus", "Client work", "My projects"]);

  await trigger.click();
  await page.getByRole("menuitemradio", { name: "Project count" }).click();
  await expect(trigger).toHaveAccessibleName("Sort: Project count, Most first");
  // Subfolders' projects count; ties go by name.
  await expect(titles).toHaveText(["My projects", "Café menus", "Client work"]);

  await page.reload();
  await expect(trigger).toHaveAccessibleName("Sort: Project count, Most first");
  await expect(titles).toHaveText(["My projects", "Café menus", "Client work"]);

  await trigger.click();
  await page.getByRole("menuitemradio", { name: "Fewest first" }).click();
  await expect(trigger).toHaveAccessibleName("Sort: Project count, Fewest first");
  await expect(titles).toHaveText(["Café menus", "Client work", "My projects"]);
  await expect(page.getByTestId("sort-status")).toHaveText("Sorted by project count. Fewest first");

  // Folder pages keep their own order.
  await page.goto(`/f/${DEFAULT_FOLDER.id}`);
  await expect(page.getByTestId("sort-menu")).toHaveAccessibleName("Sort: Date, Newest first");
});

test("the folder's menu renames a folder and protects the last one", async ({ page }) => {
  await openFoldersWithFolder(page);
  await addUrlProject(page, "example.com", "Homepage");

  const card = folderCard(page, DEFAULT_FOLDER.name);
  const trigger = card.getByRole("button", { name: "Actions for My projects" });
  await trigger.scrollIntoViewIfNeeded();
  // Bottom right of the glass, with a full 44px target once it has assembled.
  await expect.poll(async () => (await trigger.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  const [folderBox, triggerBox] = await Promise.all([
    card.getByTestId("glass-folder").boundingBox(),
    trigger.boundingBox(),
  ]);
  if (!folderBox || !triggerBox) throw new Error("The folder or its menu has no box.");
  expect(triggerBox.height).toBeGreaterThanOrEqual(44);
  expect(triggerBox.x + triggerBox.width).toBeLessThanOrEqual(folderBox.x + folderBox.width);
  expect(triggerBox.x).toBeGreaterThan(folderBox.x + folderBox.width * 0.7);
  expect(triggerBox.y + triggerBox.height).toBeLessThanOrEqual(folderBox.y + folderBox.height);
  // Its center: the target keeps its 44px on a phone's smaller folders.
  expect(triggerBox.y + triggerBox.height / 2).toBeGreaterThan(
    folderBox.y + folderBox.height * 0.75,
  );

  await trigger.click();
  await expect(
    page.getByRole("menuitem", { name: "Can't delete your only folder" }),
  ).toBeDisabled();
  await page.getByRole("menuitem", { name: "Rename folder" }).click();
  const rename = page.getByRole("dialog", { name: "Rename folder" });
  await rename.getByLabel("Folder name").fill("Website");
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(folderCard(page, "Website").locator(".gf-title")).toHaveText("Website");
  await expect(
    folderCard(page, "Website").getByRole("link", { name: /^Open Website/ }),
  ).toHaveCount(1);
});

test("with two folders the folder's menu deletes one", async ({ page }) => {
  await openFoldersWithFolder(page);
  await addUrlProject(page, "example.com", "Homepage");
  await addFolder(page, "Client work");

  await folderCard(page, "Client work").getByTestId("folder-card-menu").click();
  await page.getByRole("menuitem", { name: "Delete folder" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete Client work?" });
  await confirm.getByRole("button", { name: "Delete folder" }).click();
  // Filtered: the "Added Homepage" toast may still be on its way out.
  await expect(page.getByTestId("toast").filter({ hasText: "Deleted Client work" })).toBeVisible();
  await expect(folderCard(page, "Client work")).toHaveCount(0);
  await expect(page.getByTestId("folder-card")).toHaveCount(1);
});

test("old ?folder= links redirect and unknown folders offer a way back", async ({ page }) => {
  await addDefaultFolder(page);
  await page.goto(`/?folder=${DEFAULT_FOLDER.id}`);
  await expect(page).toHaveURL(new RegExp(`/f/${DEFAULT_FOLDER.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(DEFAULT_FOLDER.name);

  await page.goto("/f/does-not-exist");
  await expect(page.getByTestId("folder-not-found")).toBeVisible();
  await page.getByRole("link", { name: "Back to Overview" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(overviewLink(page)).toHaveAttribute("aria-current", "page");
});

test("folder sheets are previews, never tiny targets, at rest or fanned", async ({
  page,
  isMobile,
}) => {
  // Four picture projects in one folder and two in a subfolder: the stacks axe used to flag.
  const now = Date.now();
  const pages = (id: string): ProjectSource => ({
    kind: "pages",
    origin: "image",
    fileName: `${id}.png`,
    pages: [
      { id: `${id}-p`, blobKey: `page:${id}-p`, name: `${id}.png`, width: 1600, height: 1000 },
    ],
  });
  const project = (id: string, folderId: string, index: number): Project => ({
    id,
    folderId,
    name: `Project ${id}`,
    source: pages(id),
    createdAt: now + index,
    updatedAt: now + index,
  });
  const data: SquintData = {
    version: 3,
    folders: [
      { id: DEFAULT_FOLDER.id, name: DEFAULT_FOLDER.name, createdAt: now - 10, parentId: null },
      { id: "fa", name: "Alpha", createdAt: now, parentId: null },
      { id: "fb", name: "Beta", createdAt: now + 1, parentId: "fa" },
    ],
    projects: [
      ...["p1", "p2", "p3", "p4"].map((id, index) => project(id, DEFAULT_FOLDER.id, index)),
      ...["p5", "p6"].map((id, index) => project(id, "fb", index + 4)),
    ],
    comments: [],
    snapshots: [],
    replies: [],
    authorName: null,
  };
  await seedWorkspace(page, data);

  for (const path of ["/folders", "/f/fa"]) {
    await page.goto(path);
    const sheets = page.getByTestId("folder-sheet");
    await expect(sheets.first()).toBeAttached();
    // Never tab stops or links of their own: the folder's link stands for them.
    await expect(sheets.first()).not.toHaveAttribute("href");
    await expect(sheets.first()).not.toHaveAttribute("tabindex");
    const atRest = await new AxeBuilder({ page })
      .withRules(["target-size", "aria-hidden-focus"])
      .analyze();
    expect(atRest.violations).toEqual([]);
    // Touch screens never fan, so the stack is all there is to check.
    if (isMobile) continue;

    // Keyboard focus on the folder fans the files out; Tab still goes on to its menu.
    const folderLink = page.getByTestId("folder-link").first();
    await folderLink.focus();
    await expect.poll(() => sheetLift(sheets.first())).toBeLessThan(-40);
    const fanned = await new AxeBuilder({ page })
      .withRules(["target-size", "aria-hidden-focus"])
      .analyze();
    expect(fanned.violations).toEqual([]);
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("folder-card-menu").first()).toBeFocused();
  }
});
