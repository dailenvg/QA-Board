import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  DEFAULT_FOLDER,
  postComment,
  shareImageProject,
  shareWorkspaceProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { e2eWorkspaceId } from "./workspace-db";

/**
 * Folder links (4b-4 PR 6a): no team UI yet, so the link and its projects are made through the
 * team API, as the dialog (PR 6b) will make them. The guest sees only the projects added, opens
 * one, and comments through the folder link onto that project's own review link.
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
  const response = await page.request.post(await folderApi(), {
    headers: { "content-type": "application/json" },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as FolderLink;
}

/** Adds `projectId` to the link with the share the link's GET named for it. */
async function addToLink(page: Page, link: FolderLink, projectId: string): Promise<void> {
  const shareId = link.pending.find((entry) => entry.projectId === projectId)?.shareId;
  expect(shareId).toBeTruthy();
  const response = await page.request.put(await folderApi("/entries"), {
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
  const elsewhere = await page.request.post(`/api/w/${await e2eWorkspaceId()}/folders`, {
    data: { id: "elsewhere", name: "Elsewhere", parentId: null },
  });
  expect(elsewhere.status()).toBe(201);
  const link = await createFolderLink(page);
  await addToLink(page, link, projectId);

  const { context, guest } = await guestBrowser(browser);
  await guest.goto(`/s/${link.token}`);
  await expect(tiles(guest)).toHaveCount(1);
  const href = (await tiles(guest).getByRole("link").getAttribute("href")) ?? "";

  const moved = await page.request.patch(`/api/w/${await e2eWorkspaceId()}/projects/${projectId}`, {
    data: { folderId: "elsewhere" },
  });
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
