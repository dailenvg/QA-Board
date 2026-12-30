import { expect, type Locator, type Page } from "@playwright/test";
import type { CaptureErrorCode } from "../lib/capture/types";
import type { FrameCheckResult } from "../lib/frame-check/types";
import type { SquintData } from "../lib/store/types";
import { snapshotPng } from "./sample-snapshot";
import { e2eWorkspaceId } from "./workspace-db";
import { asApp } from "./as-app";

/** Answers /api/frame-check locally so tests never depend on the network. */
export async function mockFrameCheck(page: Page, result: FrameCheckResult): Promise<void> {
  await page.route("**/api/frame-check?**", (route) => route.fulfill({ json: result }));
}

export const SNAPSHOT_HEIGHT = 2400;

/**
 * Answers /api/capture locally (a striped PNG at the requested width, or an
 * error), so tests never launch a browser or touch the network. `partial`
 * answers as a long page that ran out of time. Returns how many captures were
 * asked for.
 */
export async function mockCapture(
  page: Page,
  {
    failWith,
    delayMs = 0,
    partial = false,
  }: { failWith?: CaptureErrorCode; delayMs?: number; partial?: boolean } = {},
): Promise<() => number> {
  let calls = 0;
  await page.unroute("**/api/capture");
  await page.route("**/api/capture", async (route) => {
    calls += 1;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (failWith) {
      await route.fulfill({ status: 502, json: { error: failWith } });
      return;
    }
    const { width } = route.request().postDataJSON() as { width: number };
    await route.fulfill({
      contentType: "image/png",
      headers: {
        "x-capture-width": String(width),
        "x-capture-height": String(SNAPSHOT_HEIGHT),
        ...(partial ? { "x-capture-partial": "1" } : {}),
      },
      body: snapshotPng(width, SNAPSHOT_HEIGHT),
    });
  });
  return () => calls;
}

/**
 * The folder most specs work in. A fresh workspace has no folders (the person creates
 * the first one), so `addDefaultFolder` makes it, and `openFolder` does by default.
 */
export const DEFAULT_FOLDER = { id: "default", name: "My projects" } as const;

/** `path` below a workspace's API (`/api/w/<id>`): this test's, unless `workspaceId` names another. */
async function workspaceApi(path: string, workspaceId?: string): Promise<string> {
  return `/api/w/${workspaceId ?? (await e2eWorkspaceId())}${path}`;
}

/**
 * Adds DEFAULT_FOLDER to the signed-in workspace through the server, oldest so it comes
 * first, keeping everything else. Takes effect on the next page load.
 */
export async function addDefaultFolder(page: Page, workspaceId?: string): Promise<void> {
  const response = await asApp(page.request).post(await workspaceApi("/folders", workspaceId), {
    data: { ...DEFAULT_FOLDER, parentId: null, createdAt: 0 },
  });
  // 409: it's already there.
  expect([201, 409]).toContain(response.status());
}

/** Opens a folder's page (adding DEFAULT_FOLDER first). Creating a project there opens it in the viewer. */
export async function openFolder(page: Page, id: string = DEFAULT_FOLDER.id): Promise<void> {
  if (id === DEFAULT_FOLDER.id) await addDefaultFolder(page);
  await page.goto(`/f/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The open folder's ⋯ button: the page has one for each layout, and only one shows. */
export function folderMenu(page: Page): Locator {
  return page.getByTestId("folder-menu").filter({ visible: true });
}

/**
 * Marks the shared review's "How it works" guide as seen in this page's browser, so it
 * doesn't open over a client's first visit. Call before opening the link.
 */
export async function skipReviewGuide(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("squint:review-guide-seen", "1"));
}

/**
 * A website project named `name` in DEFAULT_FOLDER with a review link, made
 * through the server as the Share dialog makes it, in the e2e workspace (or
 * `workspaceId`, which `page` must be signed in to), showing `url`. Returns the
 * link's token and the project's id.
 */
export async function shareWorkspaceProject(
  page: Page,
  name: string,
  workspaceId?: string,
  url = "https://example.com/",
): Promise<{ token: string; projectId: string }> {
  await addDefaultFolder(page, workspaceId);
  const id = `shared-${Date.now().toString(36)}`;
  const source = { kind: "url", url } as const;
  const project = await asApp(page.request).post(await workspaceApi("/projects", workspaceId), {
    data: { id, folderId: DEFAULT_FOLDER.id, name, source },
  });
  expect(project.status()).toBe(201);
  const created = await asApp(page.request).post("/api/shares", {
    // Share creation is limited per client address (10 a minute); a documentation-range
    // address of its own keeps these out of the budget the specs' browsers rely on.
    headers: { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}` },
    data: { project: { name, source, createdAt: Date.now() }, snapshots: [], comments: [] },
  });
  expect(created.status()).toBe(201);
  const { shareId, token, ownerKey } = (await created.json()) as Record<string, string>;
  const linked = await asApp(page.request).put(
    await workspaceApi(`/projects/${id}/share-link`, workspaceId),
    { data: { shareId, token, ownerKey } },
  );
  expect(linked.status()).toBe(200);
  return { token: token ?? "", projectId: id };
}

/**
 * An image project in DEFAULT_FOLDER with a review link, made in the owner's
 * viewer. Its share is created from an address of its own, so these links stay
 * out of the 10-a-minute budget the other specs' browsers share.
 */
export async function shareImageProject(page: Page, fileName: string): Promise<string> {
  await page.route("**/api/shares", (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
      },
    }),
  );
  await openFolder(page);
  await createImageProject(page, fileName);
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  const link = (await dialog.getByTestId("copy-share-link").getAttribute("data-url"))!;
  await expect(dialog.getByTestId("share-sync")).toHaveAttribute("data-sync", "synced");
  await page.keyboard.press("Escape");
  await page.unroute("**/api/shares");
  return link;
}

/** Puts the image project the page is on onto the default folder's link; the link's token. */
export async function onFolderLink(page: Page): Promise<string> {
  const projectId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const api = await workspaceApi(`/folders/${DEFAULT_FOLDER.id}/share-link`);
  const made = await asApp(page.request).post(api, {
    headers: { "content-type": "application/json" },
  });
  expect(made.status()).toBe(201);
  const link = (await made.json()) as {
    token: string;
    pending: Array<{ projectId: string; shareId?: string }>;
  };
  const shareId = link.pending.find((entry) => entry.projectId === projectId)?.shareId;
  const added = await asApp(page.request).put(`${api}/entries`, {
    data: { entries: [{ projectId, shareId }] },
  });
  expect(added.status()).toBe(200);
  return link.token;
}

/** Revokes DEFAULT_FOLDER's link through the server, as another tab would, behind the dialog. */
export async function offFolderLink(page: Page): Promise<void> {
  const revoked = await asApp(page.request).delete(
    await workspaceApi(`/folders/${DEFAULT_FOLDER.id}/share-link`),
    { headers: { "content-type": "application/json" } },
  );
  expect(revoked.status()).toBe(204);
}

/**
 * Shows one of the Share window's steps: on a phone it's a tab (Invite or
 * Settings) to choose; on wider screens both are always there.
 */
export async function showShareTab(dialog: Locator, tab: "invite" | "settings"): Promise<void> {
  const button = dialog.getByTestId(`share-tab-${tab}`);
  if (await button.isVisible()) {
    await button.click();
    await expect(button).toHaveAttribute("aria-selected", "true");
  }
}

/** Revokes a project's review link, as its Share dialog does. */
export async function revokeWorkspaceLink(page: Page, projectId: string): Promise<void> {
  // Workspace writes must say they're JSON, even without a body (a plain form can't).
  const response = await asApp(page.request).delete(
    await workspaceApi(`/projects/${projectId}/share-link`),
    { headers: { "content-type": "application/json" } },
  );
  expect(response.status()).toBe(204);
}

/**
 * Sets (or, with null, removes) the password on a project's review link through the owner
 * API, and returns what it answers: `{ hasPassword, passwordSetAt }`.
 */
export async function setLinkPassword(
  page: Page,
  projectId: string,
  password: string | null,
): Promise<{ hasPassword: boolean; passwordSetAt: number | null }> {
  const url = await workspaceApi(`/projects/${projectId}/share-link/password`);
  const response =
    password === null
      ? await asApp(page.request).delete(url, { headers: { "content-type": "application/json" } })
      : await asApp(page.request).put(url, { data: { password } });
  expect(response.status()).toBe(200);
  return (await response.json()) as { hasPassword: boolean; passwordSetAt: number | null };
}

/** Opens the Overview and waits for the store to load. */
export async function openOverview(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("overview-hero")).toBeVisible();
}

export const OVERVIEW_HEADLINE = {
  empty: "Welcome to Squint",
  filled: "Your projects at a glance",
};

/** The workspace's own navigation, one name in both layouts: the sidebar's on desktop, the bar's on phones and tablets. */
export function workspaceNav(page: Page): Locator {
  return page.getByRole("navigation", { name: "Workspace navigation" });
}

/** A place in the workspace's navigation, not a link in a page's content. */
export function navLink(page: Page, name: "Overview" | "Folders" | "Account"): Locator {
  return workspaceNav(page).getByRole("link", { name, exact: true });
}

/**
 * The signed-in person's card: at the foot of the sidebar on desktop, on every page; on phones
 * and tablets at the top of the account pages only.
 */
export function accountCard(page: Page): Locator {
  return page
    .getByTestId("sidebar-account")
    .or(page.getByTestId("account-profile"))
    .filter({ visible: true });
}

/** Opens the account menu, through Account first where the page doesn't show it. */
export async function openAccountMenu(page: Page): Promise<void> {
  const account = navLink(page, "Account");
  if (await account.isVisible()) await account.click();
  await accountCard(page).getByTestId("account-menu").click();
}

/**
 * Opens New folder for a top-level folder: the "+" beside the sidebar's Folders tab on desktop.
 * On phones and tablets it's the button on Folders, so from elsewhere it goes there first.
 */
export async function openNewTopLevelFolder(page: Page): Promise<void> {
  const plus = page.getByTestId("new-folder");
  if (await plus.isVisible()) {
    await plus.click();
    return;
  }
  await navLink(page, "Folders").click();
  await expect(page).toHaveURL(/\/folders$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Folders");
  await page.getByTestId("page-new-folder").click();
}

/** New project: the toolbar's on desktop, the bar's on phones and tablets. */
export function newProjectButton(page: Page): Locator {
  return page
    .getByTestId("toolbar-new-project")
    .or(page.getByTestId("app-bar-new-project"))
    .filter({ visible: true });
}

function newProjectDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "New project" });
}

export async function createUrlProject(page: Page, url: string, name: string): Promise<void> {
  await newProjectButton(page).click();
  const dialog = newProjectDialog(page);
  await dialog.getByLabel("Website address").fill(url);
  await dialog.getByLabel("Project name").fill(name);
  await dialog.getByTestId("create-project").click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
}

/** Creates an image project through the dialog, leaving the name to its file-name fallback. */
export async function createImageProject(page: Page, fileName: string): Promise<void> {
  const buffer = await samplePng(page);
  await newProjectButton(page).click();
  const dialog = newProjectDialog(page);
  await dialog.getByRole("radio", { name: "Image" }).click();
  await dialog
    .getByTestId("image-input")
    .setInputFiles({ name: fileName, mimeType: "image/png", buffer });
  // The name shows as soon as the file is chosen; Create waits until it's prepared.
  await expect(
    dialog
      .locator('[data-testid="picked-image"][data-status="ready"]')
      .filter({ hasText: fileName }),
  ).toHaveCount(1);
  await dialog.getByTestId("create-project").click();
  await expect(page.getByRole("img", { name: /the image under review/ })).toBeVisible();
}

/** Browser-drawn PNGs named `<label>.png` (lowercase), each showing its label; `heights` by label. */
export async function samplePngFiles(
  page: Page,
  labels: readonly string[],
  heights: Readonly<Record<string, number>> = {},
): Promise<Array<{ name: string; mimeType: string; buffer: Buffer }>> {
  const files = [];
  for (const label of labels) {
    files.push({
      name: `${label.toLowerCase()}.png`,
      mimeType: "image/png",
      buffer: await samplePng(page, label, heights[label]),
    });
  }
  return files;
}

/** Chooses images in the New project dialog and waits until each is prepared. */
export async function pickImages(
  page: Page,
  files: ReadonlyArray<{ name: string; mimeType: string; buffer: Buffer }>,
): Promise<Locator> {
  await newProjectButton(page).click();
  const dialog = newProjectDialog(page);
  await dialog.getByRole("radio", { name: "Image" }).click();
  await dialog.getByTestId("image-input").setInputFiles([...files]);
  await expect(dialog.locator('[data-testid="picked-image"][data-status="ready"]')).toHaveCount(
    files.length,
  );
  return dialog;
}

/** Drops a pin and posts a comment; `author` is only asked for on the first comment. */
export async function postComment(
  page: Page,
  body: string,
  position: { x: number; y: number },
  author?: string,
): Promise<void> {
  const composer = await dropPin(page, position);
  if (author) await composer.getByLabel("Your name").fill(author);
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(composer).toHaveCount(0);
}

/**
 * A real PNG, drawn by the browser, so the upload goes through decoding and
 * downscaling. 1200 px wide, `height` tall.
 */
export async function samplePng(page: Page, label = "Mockup", height = 900): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ text, tall }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = tall;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      context.fillStyle = "#deff5b";
      context.fillRect(0, 0, 1200, tall);
      context.fillStyle = "#0c54cc";
      context.font = "bold 96px sans-serif";
      context.fillText(text, 80, 200);
      return canvas.toDataURL("image/png");
    },
    { text: label, tall: height },
  );
  return Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
}

/** From this width the viewer shows its comments in a side panel; under it, in a bottom sheet. */
const SIDE_PANEL_MIN_WIDTH = 1024;

/**
 * The comments sheet's toggle once the page has hydrated, or null on a wide screen. The server
 * can't see the viewport, so it always draws the collapsed sheet: a wide screen swaps it for
 * the side panel as it hydrates (a toggle seen before then is gone by the click), and a narrow
 * one ignores a click until React has hydrated the toggle (it sets its props on the node then).
 */
async function hydratedSheetToggle(page: Page): Promise<Locator | null> {
  const panel = page.getByTestId("comments-panel");
  await expect(panel).toBeVisible();
  const toggle = panel.getByRole("button", { name: /(Show|Hide) comments/ });
  if ((page.viewportSize()?.width ?? 0) >= SIDE_PANEL_MIN_WIDTH) {
    await expect(toggle).toHaveCount(0);
    return null;
  }
  await expect
    .poll(() =>
      toggle.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps$"))),
    )
    .toBe(true);
  return toggle;
}

/** Opens or collapses the comments bottom sheet on small screens; wide screens have none. */
async function setCommentsSheet(page: Page, open: boolean): Promise<void> {
  const toggle = await hydratedSheetToggle(page);
  if (!toggle) return;
  const expanded = String(open);
  if ((await toggle.getAttribute("aria-expanded")) !== expanded) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", expanded);
}

/** The comments panel is a collapsed bottom sheet on small screens. */
export async function showComments(page: Page): Promise<void> {
  await setCommentsSheet(page, true);
}

/** Collapses the comments bottom sheet on small screens, uncovering the canvas. */
export async function hideComments(page: Page): Promise<void> {
  await setCommentsSheet(page, false);
}

export function topBarStatus(page: Page): Locator {
  return page.getByRole("banner").getByTestId("status-chip");
}

/** The only comment card in the list (the specs keep one comment at a time). */
export function onlyCommentCard(page: Page): Locator {
  return page.getByTestId("comment-card");
}

/** Switches to comment mode and clicks the canvas, returning the open composer. */
export async function dropPin(page: Page, position = { x: 120, y: 90 }): Promise<Locator> {
  await page.getByTestId("mode-comment").click();
  await page.getByTestId("comment-overlay").click({ position });
  const composer = page.getByTestId("composer");
  await expect(composer).toBeVisible();
  return composer;
}

/**
 * Clicks a composer's button (Post, Retry) once a click no longer scrolls the stage. Test-only:
 * Playwright scrolls to a button and presses it at once, and the composer slides back beside its
 * pin a frame after the stage scrolls, so a press in between can miss the button; a person's
 * press doesn't scroll the stage. A taller composer slides back under the edge more than once.
 */
export async function clickInComposer(button: Locator): Promise<void> {
  const stage = button.page().getByTestId("canvas-area");
  const scrolled = () => stage.evaluate((element) => element.scrollTop);
  await expect(async () => {
    const before = await scrolled();
    await button.click({ trial: true });
    expect(await scrolled()).toBe(before);
  }).toPass({ timeout: 5_000 });
  await button.click();
}

/** A folder's card on the Overview, by the folder's name. */
export function folderCard(page: Page, name: string): Locator {
  return page.getByTestId("folder-card").filter({ hasText: name });
}

/**
 * How far a folder sheet sits from its resting place vertically, in px: positive
 * while tucked into the pocket, strongly negative while the folder fans out.
 */
export async function sheetLift(sheet: Locator): Promise<number> {
  return sheet.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m42);
}

/**
 * Puts `data` into the signed-in workspace through the server's import (the test starts
 * from an empty one), then opens `path`. Pictures aren't uploaded.
 */
export async function seedWorkspace(page: Page, data: SquintData, path = "/"): Promise<void> {
  const { folders, projects, comments, snapshots, authorName } = data;
  const response = await asApp(page.request).post(await workspaceApi("/import"), {
    data: { folders, projects, comments, snapshots, authorName },
  });
  expect(response.status()).toBe(200);
  await page.goto(path);
}

/** Uploads a picture into the signed-in workspace as `key` of `projectId`, as the browser does. */
export async function seedFile(
  page: Page,
  projectId: string,
  key: string,
  png: Buffer,
): Promise<void> {
  const path = `/projects/${projectId}/blobs/${encodeURIComponent(key)}`;
  const response = await asApp(page.request).put(await workspaceApi(path), {
    data: png,
    headers: { "content-type": "image/png" },
  });
  expect(response.status()).toBe(201);
}

/** Waits until `locator` and everything above it are fully faded in, so axe sees real colors. */
export async function settled(locator: Locator): Promise<void> {
  await expect
    .poll(() =>
      locator.evaluateAll((elements) =>
        elements.every((element) => {
          for (let node: Element | null = element; node; node = node.parentElement) {
            if (getComputedStyle(node).opacity !== "1") return false;
          }
          return true;
        }),
      ),
    )
    .toBe(true);
}
