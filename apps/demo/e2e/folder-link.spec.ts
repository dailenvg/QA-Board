import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  DEFAULT_FOLDER,
  openFolder,
  postComment,
  shareImageProject,
  shareWorkspaceProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { e2eWorkspaceId } from "./workspace-db";
import { asApp } from "./as-app";

/**
 * Folder links (4b-4 PR 6a, 6b). The team makes one in the Share folder dialog: it links the
 * ticked projects that need a link, adds them, and leaves already-shared ones off unless ticked.
 * The other tests make the link and its projects through the team API, as the dialog does. The
 * guest sees only the projects added, opens one, and comments through the folder link onto that
 * project's own review link.
 */

interface FolderLink {
  token: string;
  pending: Array<{ projectId: string; reason: string; shareId?: string }>;
}

async function folderApi(path = "") {
  return `/api/w/${await e2eWorkspaceId()}/folders/${DEFAULT_FOLDER.id}/share-link${path}`;
}

/** Makes the default folder's link, with nothing on it yet. */
async function createFolderLink(page: Page): Promise<FolderLink> {
  const response = await asApp(page.request).post(await folderApi(), {
    headers: { "content-type": "application/json" },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as FolderLink;
}

/** Adds `projectId` to the link with the share the link's GET named for it. */
async function addToLink(page: Page, link: FolderLink, projectId: string): Promise<void> {
  const shareId = link.pending.find((entry) => entry.projectId === projectId)?.shareId;
  expect(shareId).toBeTruthy();
  const response = await asApp(page.request).put(await folderApi("/entries"), {
    data: { entries: [{ projectId, shareId }] },
  });
  expect(await response.json()).toEqual({ results: [{ projectId, outcome: "added" }] });
}

/** A signed-out browser of its own, past the review guide; at `viewport` when given. */
async function guestBrowser(browser: Browser, viewport?: { width: number; height: number }) {
  const context = await browser.newContext({ storageState: SIGNED_OUT, viewport });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  return { context, guest };
}

const tiles = (guest: Page): Locator => guest.getByTestId("folder-entry");

/** The owner's viewer pulls client comments on focus (and every 15 seconds). */
async function pullUntil(page: Page, check: Locator): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(check).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** A project in the default folder with no review link, made through the server. */
async function addPlainProject(page: Page, name: string): Promise<string> {
  const id = `plain-${Date.now().toString(36)}`;
  const response = await asApp(page.request).post(`/api/w/${await e2eWorkspaceId()}/projects`, {
    data: {
      id,
      folderId: DEFAULT_FOLDER.id,
      name,
      source: { kind: "url", url: "https://example.com/" },
    },
  });
  expect(response.status()).toBe(201);
  return id;
}

/** The guest's list, read again (it refreshes on focus). */
async function guestSees(guest: Page, names: string[]): Promise<void> {
  await expect(async () => {
    await guest.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(tiles(guest)).toHaveCount(names.length, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  for (const name of names) await expect(tiles(guest).filter({ hasText: name })).toHaveCount(1);
}

test("the team makes a folder link in the dialog, then adds an already-shared project", async ({
  page,
  browser,
}) => {
  await shareWorkspaceProject(page, "Pricing page");
  await addPlainProject(page, "Launch site");
  await openFolder(page);

  await page.getByTestId("folder-share-button").click();
  const dialog = page.getByTestId("folder-share-dialog");
  await expect(dialog.getByRole("heading", { name: "Share folder with clients" })).toBeVisible();
  // Needs a link: ticked. Already shared: left unticked, each a choice of its own.
  const launch = dialog.getByRole("checkbox", { name: "Launch site" });
  const pricing = dialog.getByRole("checkbox", { name: "Pricing page" });
  await expect(launch).toBeChecked();
  await expect(launch).toBeFocused();
  await expect(pricing).not.toBeChecked();
  await dialog.getByTestId("folder-share-create").click();

  // Linked, uploaded, then added: the link and what's on it.
  // The linking view's link field can linger a moment as View 3 comes in: read View 3's.
  const ready = dialog.getByTestId("folder-share-ready");
  const entries = ready.getByTestId("folder-share-entry");
  await expect(entries).toHaveCount(1, { timeout: 15_000 });
  await expect(entries).toContainText("Launch site");
  await expect(dialog.getByTestId("folder-share-status")).toContainText("Launch site added.");
  const url = await ready.getByTestId("folder-link-url").inputValue();

  const { context, guest } = await guestBrowser(browser);
  await guest.goto(url);
  await guestSees(guest, ["Launch site"]);
  await expect(guest.getByText("Pricing page")).toHaveCount(0);

  // Remove keeps focus on the row's one button, which now reads Undo; Undo puts it back.
  const action = entries.getByTestId("folder-share-entry-action");
  await action.click();
  await expect(dialog.getByRole("button", { name: "Undo removing Launch site" })).toBeFocused();
  await action.click();
  await expect(
    dialog.getByRole("button", { name: "Remove Launch site from the folder link" }),
  ).toBeFocused();

  // The Add view: the shared project unticked, and Add at 0 does nothing, even on Enter.
  await dialog.getByTestId("folder-share-add-pending").click();
  await expect(pricing).not.toBeChecked();
  const add = dialog.getByTestId("folder-share-add");
  await expect(add).toHaveText("Add 0 projects");
  await expect(add).toHaveAttribute("aria-disabled", "true");
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(pricing).toBeVisible();
  await pricing.check();
  await expect(add).toHaveText("Add 1 project");
  await add.click();
  await expect(entries).toHaveCount(2, { timeout: 15_000 });
  await expect(dialog.getByTestId("folder-share-status")).toContainText(/added/i);

  await guestSees(guest, ["Launch site", "Pricing page"]);
  await context.close();

  // The folder page shows it has a link.
  await dialog.getByTestId("folder-share-done").click();
  await expect(page.getByTestId("folder-shared-chip")).toHaveText("Shared");
  await expect(page.getByTestId("folder-share-button")).toHaveAccessibleName(
    "Share folder, link is on",
  );
  await expect(page.getByTestId("project-card-off-link")).toHaveCount(0);
});

test("Share folder's lists fit a 375px screen with long project and client names (U44)", async ({
  page,
}) => {
  const { projectId } = await shareWorkspaceProject(page, "Pricing page for the spring campaign");
  const named = await asApp(page.request).patch(
    `/api/w/${await e2eWorkspaceId()}/projects/${projectId}/share-link/settings`,
    { data: { clientName: "Northwind Traders International Holdings Group Limited" } },
  );
  expect(named.status()).toBe(200);
  await addPlainProject(page, "Launch site for the autumn product range");
  await page.setViewportSize({ width: 375, height: 812 });
  await openFolder(page);

  await page.getByTestId("folder-share-button").click();
  const dialog = page.getByTestId("folder-share-dialog");
  await expect(dialog.getByTestId("folder-share-flag-client")).toBeVisible();
  // Each list and row stays inside the box it's in: a long name truncates rather than widening
  // it (a fieldset's default min-content width did). Against the elements and the phone's width,
  // not innerWidth: an emulated phone (isMobile) widens its layout viewport to fit the page.
  for (const testId of ["folder-share-needs-link", "folder-share-shared"]) {
    const fit = await dialog.getByTestId(testId).evaluate((list) => {
      const box = list.parentElement as HTMLElement;
      const rows = [...list.querySelectorAll<HTMLElement>('[data-testid="folder-share-row"]')];
      return {
        list: list.getBoundingClientRect().width,
        room: box.clientWidth,
        boxScroll: box.scrollWidth,
        widest: Math.max(...rows.map((row) => row.getBoundingClientRect().right)),
        edge: box.getBoundingClientRect().right,
      };
    });
    expect(fit.list).toBeLessThanOrEqual(fit.room);
    expect(fit.boxScroll).toBeLessThanOrEqual(fit.room);
    expect(fit.widest).toBeLessThanOrEqual(fit.edge + 1);
    expect(fit.edge).toBeLessThanOrEqual(375);
  }
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(375);
});

test("a guest lists the folder link's projects, comments in one, and the team sees it", async ({
  page,
  browser,
}) => {
  await shareWorkspaceProject(page, "Pricing page");
  await shareImageProject(page, "checkout.png");
  const projectId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const link = await createFolderLink(page);
  await addToLink(page, link, projectId);

  const { context, guest } = await guestBrowser(browser);
  expect((await guest.goto(`/s/${link.token}`))?.status()).toBe(200);
  await expect(guest.getByRole("heading", { level: 1, name: DEFAULT_FOLDER.name })).toBeVisible();
  await expect(guest.getByTestId("shared-folder-count")).toHaveText("1 project");
  await expect(tiles(guest)).toHaveCount(1);
  // The other project has a review link too, but nobody added it.
  await expect(guest.getByText("Pricing page")).toHaveCount(0);
  await expect(tiles(guest).getByTestId("folder-entry-counts")).toHaveText("No comments yet");

  await tiles(guest).getByRole("link").click();
  await expect(guest).toHaveURL(new RegExp(`/s/${link.token}\\.[A-Za-z0-9_-]{22}$`));
  await expect(guest.getByRole("img", { name: /the image under review/ })).toBeVisible();
  const sent = guest.waitForResponse(
    (response) => response.url().includes("/comments") && response.request().method() === "POST",
  );
  await postComment(guest, "From the folder link", { x: 160, y: 120 }, "Cleo");
  expect((await sent).status()).toBe(201);

  await guest.getByRole("link", { name: `Back to all projects in ${DEFAULT_FOLDER.name}` }).click();
  await expect(guest).toHaveURL(new RegExp(`/s/${link.token}$`));
  await expect(tiles(guest).getByTestId("folder-entry-counts")).toContainText("1 comment · 1 open");
  await expect(tiles(guest).getByRole("link")).toBeFocused();

  await showComments(page);
  await pullUntil(
    page,
    page.getByTestId("comment-card").filter({ hasText: "From the folder link" }),
  );
  await context.close();
});

test("a project moved out of the folder leaves the guest's list at once, for good", async ({
  page,
  browser,
}) => {
  const { projectId } = await shareWorkspaceProject(page, "Launch site");
  const elsewhere = await asApp(page.request).post(`/api/w/${await e2eWorkspaceId()}/folders`, {
    data: { id: "elsewhere", name: "Elsewhere", parentId: null },
  });
  expect(elsewhere.status()).toBe(201);
  const link = await createFolderLink(page);
  await addToLink(page, link, projectId);

  const { context, guest } = await guestBrowser(browser);
  await guest.goto(`/s/${link.token}`);
  await expect(tiles(guest)).toHaveCount(1);
  const href = (await tiles(guest).getByRole("link").getAttribute("href")) ?? "";

  const moved = await asApp(page.request).patch(
    `/api/w/${await e2eWorkspaceId()}/projects/${projectId}`,
    {
      data: { folderId: "elsewhere" },
    },
  );
  expect(moved.status()).toBe(200);
  await expect(async () => {
    await guest.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(tiles(guest)).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(guest.getByTestId("shared-folder-empty")).toBeVisible();
  await expect(guest.getByText("No projects here yet")).toBeVisible();
  expect((await guest.goto(href))?.status()).toBe(404);
  await context.close();
});

test("a long project name never makes a small phone's folder page scroll sideways (U37)", async ({
  page,
  browser,
}) => {
  const name = "A very long project name that should truncate nicely on small phones";
  const { projectId } = await shareWorkspaceProject(page, name);
  const link = await createFolderLink(page);
  await addToLink(page, link, projectId);

  const phone = { width: 375, height: 812 };
  const { context, guest } = await guestBrowser(browser, phone);
  await guest.goto(`/s/${link.token}`);
  await expect(tiles(guest)).toHaveCount(1);
  await expect(tiles(guest).getByRole("heading", { name })).toBeVisible();
  // Against the phone's width, not innerWidth: an emulated phone (isMobile) widens its layout
  // viewport to fit the page, so innerWidth would grow with the overflow.
  const width = await guest.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(phone.width);
  await context.close();
});
