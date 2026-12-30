import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import {
  clickInComposer,
  createImageProject,
  createUrlProject,
  dropPin,
  hideComments,
  mockCapture,
  mockFrameCheck,
  navLink,
  newProjectButton,
  onlyCommentCard,
  OVERVIEW_HEADLINE,
  openFolder,
  postComment,
  samplePng,
  showComments,
  topBarStatus,
  openNewTopLevelFolder,
  seedWorkspace,
  shareWorkspaceProject,
} from "./squint-fixtures";
import { addWaitingClientComment } from "./workspace-db";
import { WORKSPACE_SEED } from "./workspace-seed";

test("a website project takes a comment from posted to resolved, reopened and deleted", async ({
  page,
  baseURL,
  isMobile,
}) => {
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: `${baseURL}/sandbox`,
    status: 200,
  });
  // Comment mode on a website pins to a snapshot of it.
  await mockCapture(page);
  await openFolder(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("My projects");

  await openNewTopLevelFolder(page);
  const folderDialog = page.getByRole("dialog", { name: "New folder" });
  await folderDialog.getByLabel("Folder name").fill("Client work");
  await folderDialog.getByRole("button", { name: "Create folder" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Client work");
  // Marked where the layout shows it: its row in the desktop tree, or the bar's Folders.
  if (isMobile) await expect(navLink(page, "Folders")).toHaveAttribute("aria-current", "true");
  else {
    await expect(page.getByRole("treeitem", { name: /Client work/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }

  await createUrlProject(page, `${baseURL}/sandbox`, "Sandbox review");
  await expect(
    page.getByRole("heading", { level: 1, name: "Sandbox review", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("preview-frame")).toBeVisible();
  await expect(topBarStatus(page)).toHaveAttribute("data-status", "ready");

  // C lands keyboard focus on the comment canvas; the framed site leaves the tab order.
  await expect(page.getByTestId("mode-comment")).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("c");
  await expect(page.getByTestId("comment-overlay")).toBeFocused();
  await expect(page.getByTestId("preview-frame")).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("comment-overlay")).toHaveCount(0);
  await expect(page.getByTestId("preview-frame")).not.toHaveAttribute("tabindex", "-1");

  const composer = await dropPin(page);
  await composer.getByLabel("Your name").fill("Ana");
  await composer.getByLabel("Comment", { exact: true }).fill("Tighten the hero copy.");
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(composer).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Comment 1 by Ana", exact: true })).toBeVisible();
  await expect(topBarStatus(page)).toHaveAttribute("data-status", "comments");

  await showComments(page);
  const card = onlyCommentCard(page);
  await expect(card).toContainText("Tighten the hero copy.");

  await card.getByRole("button", { name: "Edit comment 1" }).click();
  await card.getByLabel("Edit comment").fill("Tighten the hero copy and shorten the title.");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("shorten the title");
  await expect(card).toContainText("Edited");

  await card.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByTestId("toast")).toContainText("Comment resolved");
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("comments-empty")).toContainText("All caught up");
  await expect(page.getByTestId("pin")).toHaveCount(0);
  await expect(page.getByTestId("tab-resolved")).toHaveText("Resolved 1");
  await expect(topBarStatus(page)).toHaveAttribute("data-status", "resolved");

  await page.getByTestId("tab-resolved").click();
  await expect(card).toContainText("shorten the title");
  await expect(
    page.getByRole("button", { name: "Comment 1 by Ana, resolved", exact: true }),
  ).toHaveAttribute("data-status", "resolved");

  await card.getByRole("button", { name: "Reopen" }).click();
  await expect(card).toHaveCount(0);
  await expect(topBarStatus(page)).toHaveAttribute("data-status", "comments");
  await page.getByTestId("tab-active").click();
  await expect(card).toContainText("shorten the title");

  await card.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();
  await expect(page.getByTestId("comment-card")).toHaveCount(0);
  await expect(page.getByTestId("comments-empty")).toContainText("No comments yet");
  await expect(topBarStatus(page)).toHaveAttribute("data-status", "ready");

  await page.getByRole("link", { name: "Back to Client work" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Client work");
  const projectCard = page.getByTestId("project-card").filter({ hasText: "Sandbox review" });
  await expect(projectCard.getByTestId("status-chip")).toHaveAttribute("data-status", "ready");
});

test("an image project accepts a keyboard-placed pin and shows Comments in on the dashboard", async ({
  page,
}) => {
  await openFolder(page);
  const png = await samplePng(page);

  await newProjectButton(page).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("radio", { name: "Image" }).click();
  await dialog.getByTestId("image-input").setInputFiles({
    name: "checkout-mockup.png",
    mimeType: "image/png",
    buffer: png,
  });
  // The name shows as soon as the file is chosen; Create waits until it's prepared.
  await expect(
    dialog
      .locator('[data-testid="picked-image"][data-status="ready"]')
      .filter({ hasText: "checkout-mockup.png" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Project name")).toHaveValue("");
  await expect(dialog.getByLabel("Project name")).toHaveAttribute("placeholder", "checkout-mockup");
  await dialog.getByTestId("create-project").click();

  await expect(
    page.getByRole("img", { name: /checkout-mockup, the image under review/ }),
  ).toBeVisible();
  await page.getByTestId("mode-comment").click();
  await expect(page.getByTestId("comment-overlay")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Enter");

  const composer = page.getByTestId("composer");
  await composer.getByLabel("Your name").fill("Leo");
  await composer.getByLabel("Comment", { exact: true }).fill("Bigger checkout button.");
  await clickInComposer(composer.getByRole("button", { name: "Post" }));
  await expect(page.getByRole("button", { name: "Comment 1 by Leo", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Back to My projects" }).click();
  const projectCard = page.getByTestId("project-card").filter({ hasText: "checkout-mockup" });
  await expect(projectCard.getByTestId("status-chip")).toHaveAttribute("data-status", "comments");

  await page.getByRole("radio", { name: "Comments in" }).click();
  await expect(page.getByTestId("project-card")).toHaveCount(1);
  await page.getByRole("radio", { name: "Ready to review" }).click();
  await expect(page.getByTestId("dashboard-empty")).toBeVisible();
});

test("once Escape closes the composer, an immediate click lands on the canvas", async ({
  page,
}) => {
  await openFolder(page);
  await createImageProject(page, "escape-click.png");
  const first = await dropPin(page, { x: 120, y: 90 });
  const overlay = page.getByTestId("comment-overlay");
  // An error left in the first composer must not carry over to the next one.
  await first.getByLabel("Your name").fill("Leo");
  await first.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(first.getByText("Write a comment first.")).toBeVisible();
  await page.keyboard.press("Escape");

  // The composer is still fading out here and covers this point. A raw mouse click, unlike
  // locator.click(), doesn't wait for it to get out of the way.
  const box = await overlay.boundingBox();
  if (!box) throw new Error("no canvas");
  await page.mouse.click(box.x + 260, box.y + 120);

  // The new pin lands at the clicked point, not where the first one was (the docked composer on
  // a phone doesn't move with it).
  await expect
    .poll(async () => (await page.getByLabel("New comment position").boundingBox())?.x ?? 0)
    .toBeGreaterThan(box.x + 200);

  const next = page.getByTestId("composer");
  await expect(next.getByText("Write a comment first.")).toHaveCount(0);
  await expect(next.locator(":focus")).toHaveCount(1);
});

test("the crosshair shows after a keyboard post but not after a mouse post", async ({ page }) => {
  await openFolder(page);
  await createImageProject(page, "crosshair.png");
  const crosshair = page.getByTestId("crosshair");

  const composer = await dropPin(page);
  await composer.getByLabel("Your name").fill("Leo");
  await composer.getByLabel("Comment", { exact: true }).fill("Mouse post.");
  await clickInComposer(composer.getByRole("button", { name: "Post" }));
  await expect(composer).toHaveCount(0);
  await expect(page.getByTestId("comment-overlay")).toBeFocused();
  await expect(crosshair).toHaveCount(0);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const second = page.getByTestId("composer");
  await second.getByLabel("Comment", { exact: true }).fill("Keyboard post.");
  await second.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(second).toHaveCount(0);
  await expect(page.getByTestId("comment-overlay")).toBeFocused();
  await expect(crosshair).toBeVisible();
});

test("Browse on a site that refuses framing offers a screenshot instead", async ({ page }) => {
  await mockFrameCheck(page, {
    verdict: "blocked",
    reason: "x-frame-options",
    finalUrl: "https://blocked.example/",
  });
  await openFolder(page);
  await createUrlProject(page, "blocked.example", "Blocked site");
  // It opens on its snapshot in Comment mode; Browse is a click away.
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-mode", "comment");
  await page.getByTestId("mode-browse").click();

  const fallback = page.getByTestId("frame-fallback");
  await expect(fallback).toContainText("This site can't be shown here");
  await expect(fallback.getByRole("link", { name: /Open site in new tab/ })).toHaveAttribute(
    "href",
    "https://blocked.example/",
  );

  await fallback.getByTestId("screenshot-input").setInputFiles({
    name: "blocked-home.png",
    mimeType: "image/png",
    buffer: await samplePng(page, "Screenshot"),
  });
  await expect(
    page.getByRole("img", { name: /Blocked site, the image under review/ }),
  ).toBeVisible();
  await expect(fallback).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Open the original site/ })).toHaveAttribute(
    "href",
    "https://blocked.example/",
  );
});

test("an unknown project id shows a way back", async ({ page }) => {
  await page.goto("/p/does-not-exist");
  await expect(page.getByTestId("project-not-found")).toBeVisible();
  await page.getByRole("link", { name: "Back to Overview" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(OVERVIEW_HEADLINE.empty);
});

test("a name typed after the address is kept exactly as typed", async ({ page }) => {
  await mockFrameCheck(page, {
    verdict: "blocked",
    reason: "csp",
    finalUrl: "https://acme.example/",
  });
  await openFolder(page);
  await newProjectButton(page).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Website address").fill("acme.example");
  // A mouse user clicks straight into the name field and types.
  await dialog.getByLabel("Project name").click();
  await expect(dialog.getByLabel("Website address")).toHaveValue("https://acme.example/");
  await expect(dialog.getByLabel("Project name")).toHaveAttribute("placeholder", "acme.example");
  await dialog.getByLabel("Project name").pressSequentially("Homepage");
  await expect(dialog.getByLabel("Project name")).toHaveValue("Homepage");
  await dialog.getByTestId("create-project").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Homepage", exact: true }),
  ).toBeVisible();
});

test("deleting a comment or a project can be undone", async ({ page }) => {
  await openFolder(page);
  await createImageProject(page, "undo-check.png");

  await postComment(page, "First note", { x: 100, y: 80 }, "Ana");
  await postComment(page, "Second note", { x: 220, y: 160 });
  await expect(page.getByRole("button", { name: "Comment 2 by Ana", exact: true })).toBeVisible();

  await showComments(page);
  const first = page.getByTestId("comment-card").filter({ hasText: "First note" });
  await first.getByRole("button", { name: "Resolve" }).click();
  await page.getByTestId("tab-resolved").click();
  await first.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();
  await expect(first).toHaveCount(0);
  // With the first comment gone, the second one is numbered 1 for now.
  await expect(page.getByRole("button", { name: "Comment 1 by Ana", exact: true })).toBeVisible();

  // The previous toast is still fading out for a moment, so pick this one by its text.
  const toast = page.getByTestId("toast").filter({ hasText: "Comment deleted" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();

  await expect(
    page.getByRole("button", { name: "Comment 1 by Ana, resolved", exact: true }),
  ).toHaveAttribute("data-status", "resolved");
  await expect(page.getByRole("button", { name: "Comment 2 by Ana", exact: true })).toBeVisible();
  await expect(first).toBeVisible();
  await expect(first.getByRole("button", { name: "Reopen" })).toBeVisible();
  await expect(page.getByTestId("tab-resolved")).toHaveText("Resolved 1");

  await page.getByRole("link", { name: "Back to My projects" }).click();
  const card = page.getByTestId("project-card").filter({ hasText: "undo-check" });
  await card.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete undo-check?" })
    .getByRole("button", { name: "Delete project" })
    .click();
  await expect(card).toHaveCount(0);
  const projectToast = page.getByTestId("toast").filter({ hasText: "Deleted undo-check" });
  await expect(projectToast).toBeVisible();
  await projectToast.getByRole("button", { name: "Undo" }).click();
  await expect(card.getByTestId("status-chip")).toHaveAttribute("data-status", "comments");
  await card.getByRole("link", { name: "undo-check" }).click();
  await expect(page.getByRole("button", { name: "Comment 2 by Ana", exact: true })).toBeVisible();
});

/** Opens a new image project with a comment by Ana, and its comments; the Details dialog. */
async function openCommented(page: Page, fileName: string): Promise<Locator> {
  await openFolder(page);
  await createImageProject(page, fileName);
  await postComment(page, "The footer wraps.", { x: 100, y: 80 }, "Ana");
  await showComments(page);
  return page.getByRole("dialog", { name: "Details", exact: true });
}

/** The Details dialog names the comment and the browser it was posted from. */
async function expectDetails(dialog: Locator): Promise<void> {
  await expect(dialog).toContainText("Comment 1 by Ana");
  const details = dialog.getByTestId("browser-details");
  await expect(details.locator("dt")).toHaveText([
    "Browser",
    "Operating system",
    "Window size",
    "Pixel ratio",
    "Posted from",
  ]);
  // Playwright's Desktop Chrome: Chrome on Windows NT 10.0, a 1280 by 720 window at 1x.
  await expect(details.locator("dd")).toHaveText([
    /^Chrome \d+$/,
    /^Windows/,
    "1280 × 720",
    "1×",
    "Squint",
  ]);
}

/** Get info from the pin's popover, which stays open. */
async function getInfoFromPin(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
  const popover = page.getByTestId("pin-popover");
  await popover.getByRole("button", { name: "Actions for comment 1" }).click();
  await popover.getByRole("menuitem", { name: "Get info" }).click();
  return popover;
}

// Three tests (the card, Undo and a reload, the pin's popover): most of their clicks wait for
// something to finish sliding in, and all in one they ran past a test's 30 s on a slow machine.
test("Get info shows the browser a comment was posted from, and copies it", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const dialog = await openCommented(page, "browser-info.png");

  await onlyCommentCard(page).getByRole("button", { name: "Actions for comment 1" }).click();
  await page.getByRole("menuitem", { name: "Get info" }).click();
  await expectDetails(dialog);
  await dialog.getByRole("button", { name: "Copy details" }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Details copied." })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^Browser: Chrome \d+\n[\s\S]*\nPosted from: Squint\nUser agent: Mozilla\/5\.0 /,
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
});

test("Get info keeps the browser a comment was posted from through Undo and reload", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  const dialog = await openCommented(page, "browser-info-kept.png");
  const card = onlyCommentCard(page);

  // Undo puts back the details it was posted with; the server has them after a reload.
  await card.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();
  await expect(card).toHaveCount(0);
  await page
    .getByTestId("toast")
    .filter({ hasText: "Comment deleted" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(card).toBeVisible();
  await page.reload();
  await showComments(page);

  await getInfoFromPin(page);
  await expectDetails(dialog);
});

test("Get info opens from the pin's popover too, and Escape closes one thing at a time", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  const dialog = await openCommented(page, "browser-info-pin.png");

  // Escape closes the dialog and leaves the popover open.
  const popover = await getInfoFromPin(page);
  await expectDetails(dialog);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(popover).toBeVisible();

  // Escape closes the open menu first, then the popover.
  await popover.getByRole("button", { name: "Actions for comment 1" }).click();
  await expect(popover.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover.getByRole("menu")).toHaveCount(0);
  await expect(popover).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
});

test("a thread takes replies, an edit, a delete with Undo, and is all there after a reload", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await openFolder(page);
  await createImageProject(page, "replies.png");
  await postComment(page, "The header wraps.", { x: 100, y: 80 }, "Ana");
  await showComments(page);
  const card = onlyCommentCard(page);
  const replies = card.getByTestId("reply");
  const box = card.getByRole("textbox", { name: "Reply", exact: true });
  const activeTab = await page.getByTestId("tab-active").textContent();

  // The new comment's card is selected, with a Reply button where its box will be; pressing it
  // opens the box with focus in it. An empty reply says why, Enter sends, Shift+Enter breaks
  // the line.
  await expect(card.locator("[data-card-select]")).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveCount(0);
  await card.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(box).toBeFocused();
  await box.press("Enter");
  await expect(card.getByText("Write a reply first.")).toBeVisible();
  await box.fill("On it.");
  await box.press("Enter");
  await expect(replies).toHaveCount(1);
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await box.pressSequentially("Line one");
  await box.press("Shift+Enter");
  await box.pressSequentially("Line two");
  await box.press("Enter");
  await expect(replies).toHaveCount(2);
  await expect
    .poll(() => replies.nth(1).getByTestId("reply-body").innerText())
    .toBe("Line one\nLine two");
  // Replies never count as comments (D6).
  await expect(page.getByTestId("tab-active")).toHaveText(activeTab ?? "");

  // Edit the first; focus comes back to its More button.
  const first = replies.first();
  await first.getByRole("button", { name: "Actions for reply by Ana" }).click();
  await first.getByRole("menuitem", { name: "Edit" }).click();
  await first.getByLabel("Edit reply").fill("On it, today.");
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first).toContainText("On it, today.");
  await expect(first.getByTestId("comment-edited")).toBeVisible();
  await expect(first.getByRole("button", { name: "Actions for reply by Ana" })).toBeFocused();

  // Delete the second, then Undo.
  const second = replies.nth(1);
  await second.getByRole("button", { name: "Actions for reply by Ana" }).click();
  await second.getByRole("menuitem", { name: "Delete" }).click();
  await expect(replies).toHaveCount(1);
  await expect(first.getByRole("button", { name: "Actions for reply by Ana" })).toBeFocused();
  await page
    .getByTestId("toast")
    .filter({ hasText: "Reply deleted" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(replies).toHaveCount(2);

  // Deleting the comment with only Ana's replies keeps Undo, which brings them back too.
  await card.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();
  await expect(card).toHaveCount(0);
  // Undo posts the comment, then each reply; the reload waits for the server to have them all.
  let repliesPosted = 0;
  page.on("response", (response) => {
    const posted = response.request().method() === "POST" && response.ok();
    if (posted && new URL(response.url()).pathname.endsWith("/replies")) repliesPosted += 1;
  });
  await page
    .getByTestId("toast")
    .filter({ hasText: "Comment deleted" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(card).toBeVisible();
  await expect(card.getByTestId("reply-summary")).toContainText("2 replies");
  await expect.poll(() => repliesPosted).toBe(2);

  await page.reload();
  await showComments(page);
  await expect(card.getByTestId("reply-summary")).toContainText(/2 replies.*Ana, /);
  await expect(card.locator("[data-card-select]")).toHaveAccessibleDescription(/2 replies/);

  // The pin's popover has the whole thread, and its own reply box.
  await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
  const popover = page.getByTestId("pin-popover");
  const thread = popover.getByTestId("reply");
  await expect(thread).toHaveCount(2);
  await expect(thread.first()).toContainText("On it, today.");
  await expect(thread.first().getByTestId("comment-edited")).toBeVisible();
  await expect(thread.nth(1)).toContainText("Line two");
  const popoverBox = popover.getByRole("textbox", { name: "Reply", exact: true });
  await popoverBox.fill("From the pin.");
  await popoverBox.press("Enter");
  await expect(thread).toHaveCount(3);
  await expect(thread.nth(2)).toBeInViewport();
  // While the popover has the thread, the card sums it up; one click on the card moves the thread
  // back there, closing the popover, and the words typed in the popover come along.
  await expect(card.getByTestId("reply-composer")).toHaveCount(0);
  await popoverBox.fill("Typed in the pin.");
  await card.locator("[data-card-select]").click();
  await expect(popover).toHaveCount(0);
  await expect(card.locator("[data-card-select]")).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveValue("Typed in the pin.");
  await box.press("Enter");
  await expect(replies).toHaveCount(4);
  await expect(box).toHaveValue("");
});

test("a client's comment opens its More menu inside the list, and says its details weren't kept", async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await page.route("https://example.com/**", (route) => route.abort());
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: `${baseURL}/sandbox`,
    status: 200,
  });
  await mockCapture(page);
  await seedWorkspace(page, WORKSPACE_SEED, "/sandbox");
  const { projectId } = await shareWorkspaceProject(page, "Client site");
  await addWaitingClientComment(projectId, {
    id: "older-client-1",
    body: "Is this the final logo?",
    author: "Cleo",
    createdAt: Date.now(),
  });
  await page.goto(`/p/${projectId}`);
  await showComments(page);
  const card = onlyCommentCard(page).filter({ hasText: "Is this the final logo?" });
  // Not the member's own: no Edit, so More sits right after Resolve.
  await expect(card.getByRole("button", { name: /^Edit/ })).toHaveCount(0);

  await card.getByRole("button", { name: "Actions for comment 1" }).click();
  const menu = card.getByRole("menu");
  await expect(menu).toBeVisible();
  const list = page.getByRole("list", { name: "Active comments" });
  const [menuBox, listBox] = await Promise.all([menu.boundingBox(), list.boundingBox()]);
  expect(menuBox && listBox).toBeTruthy();
  if (menuBox && listBox) {
    expect(menuBox.x).toBeGreaterThanOrEqual(listBox.x);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(listBox.x + listBox.width);
  }
  expect(await list.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);

  await menu.getByRole("menuitem", { name: "Get info" }).click();
  const dialog = page.getByRole("dialog", { name: "Details", exact: true });
  await expect(dialog).toContainText("Comment 1 by Cleo");
  await expect(dialog.getByTestId("browser-details-empty")).toHaveText(
    "Not recorded. This was posted before Squint kept browser details.",
  );
  await expect(dialog.getByRole("button", { name: "Copy details" })).toHaveCount(0);
  const done = dialog.getByRole("button", { name: "Done" });
  await expect(done).toBeFocused();
  await expect(done).toHaveAccessibleDescription(
    "Not recorded. This was posted before Squint kept browser details.",
  );
  await done.click();
  await expect(dialog).toHaveCount(0);
});

test("a comment's priority is picked when posting, changed from More, and sorts and filters the list", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await openFolder(page);
  await createImageProject(page, "priority.png");
  await postComment(page, "Logo is blurry.", { x: 100, y: 80 }, "Ana");
  // The second goes up as Must fix, picked in the composer (None is picked to start, D9).
  const composer = await dropPin(page, { x: 300, y: 160 });
  const priority = composer.getByRole("radiogroup", { name: "Priority" });
  await expect(priority.getByRole("radio", { name: "None" })).toBeChecked();
  await priority.getByRole("radio", { name: "Must fix" }).click();
  await expect(priority.getByRole("radio", { name: "Must fix" })).toBeChecked();
  await composer.getByLabel("Comment", { exact: true }).fill("The footer wraps.");
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  await expect(composer).toHaveCount(0);
  await showComments(page);

  const cards = page.getByTestId("comment-card");
  const footer = cards.filter({ hasText: "The footer wraps." });
  const logo = cards.filter({ hasText: "Logo is blurry." });
  await expect(footer.getByTestId("comment-priority")).toHaveText("Priority: Must fix");
  await expect(logo.getByTestId("comment-priority")).toHaveCount(0);
  const mustPin = page.getByRole("button", { name: "Comment 2 by Ana, must fix", exact: true });
  await expect(mustPin.getByTestId("priority-dot")).toHaveAttribute("data-priority", "must");

  // Sort by priority: Must fix first; the pins keep their numbers.
  const view = page.getByRole("button", { name: "Sort and filter" });
  await expect(page.getByTestId("comment-view-indicator")).toHaveCount(0);
  await view.click();
  await page.getByRole("menuitemradio", { name: "Priority", exact: true }).click();
  await expect(cards.first()).toContainText("The footer wraps.");
  await expect(page.getByTestId("comment-view-indicator")).toBeVisible();

  // Show only those without a priority: the Must fix card and pin leave.
  await view.click();
  await page
    .getByRole("group", { name: "Priority" })
    .getByRole("menuitemradio", { name: "No priority" })
    .click();
  await expect(cards).toHaveCount(1);
  await expect(mustPin).toHaveCount(0);
  await expect(page.getByTestId("comments-shown")).toHaveText("1 comment shown");

  // Marked Nit from its More menu, the last one leaves too; Show all brings both back.
  await logo.getByRole("button", { name: "Actions for comment 1" }).click();
  const menu = page.getByRole("menu", { name: "Actions for comment 1" });
  await expect(menu.getByRole("menuitemradio", { name: "None" })).toBeChecked();
  const saved = page.waitForResponse(
    (response) =>
      /\/api\/w\/[^/]+\/projects\/[^/]+\/comments\/[^/]+$/.test(response.url()) &&
      response.request().method() === "PATCH",
  );
  await menu.getByRole("menuitemradio", { name: "Nit" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("change-status")).toHaveText("Comment 1 marked Nit.");
  await expect(cards).toHaveCount(0);
  const empty = page.getByTestId("comments-empty");
  await expect(empty).toContainText("No comments without a priority here");
  await expect(empty).toContainText("Change the filter to see the rest.");
  await empty.getByRole("button", { name: "Show all" }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("The footer wraps.");
  await expect(logo.getByTestId("comment-priority")).toHaveText("Priority: Nit");

  // Saved on the server; the sort and filter are for this visit only.
  await page.reload();
  await showComments(page);
  await expect(page.getByTestId("comment-view-indicator")).toHaveCount(0);
  await expect(cards.first()).toContainText("Logo is blurry.");
  await expect(logo.getByTestId("comment-priority")).toHaveText("Priority: Nit");
  await expect(footer.getByTestId("comment-priority")).toHaveText("Priority: Must fix");
  await expect(
    page.getByRole("button", { name: "Comment 1 by Ana, nit", exact: true }),
  ).toBeVisible();

  // Sort and filter, all options, opens on the checked one; More, which mixes actions in, on
  // its first item (Copy link), whatever the priority.
  await view.click();
  await expect(page.getByRole("menuitemradio", { name: "Pin number" })).toBeFocused();
  await page
    .getByRole("group", { name: "Priority" })
    .getByRole("menuitemradio", { name: "Must fix" })
    .click();
  await expect(cards).toHaveCount(1);
  await footer.getByRole("button", { name: "Actions for comment 2" }).click();
  const more = page.getByRole("menu", { name: "Actions for comment 2" });
  await expect(more.getByRole("menuitemradio", { name: "Must fix" })).toBeChecked();
  await expect(more.getByRole("menuitem", { name: "Copy link" })).toBeFocused();
  await page.keyboard.press("Escape");

  // In Browse mode, a change from the pin's popover that the filter hides closes the popover
  // with its pin, and focus goes to the comments panel's heading, never the page.
  await page.getByTestId("mode-browse").click();
  await mustPin.click();
  const popover = page.getByTestId("pin-popover");
  await popover.getByRole("button", { name: "Actions for comment 2" }).click();
  await popover.getByRole("menuitemradio", { name: "Should fix" }).click();
  await expect(popover).toHaveCount(0);
  await expect(mustPin).toHaveCount(0);
  await expect(page.getByTestId("change-status")).toHaveText("Comment 2 marked Should fix.");
  await expect(page.getByRole("heading", { name: "Comments", exact: true })).toBeFocused();
});

test("on a phone, a priority filter picked with the comments sheet closed opens it", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "The comments sheet is a phone's.");
  await openFolder(page);
  await createImageProject(page, "priority-phone.png");
  await postComment(page, "Logo is blurry.", { x: 100, y: 80 }, "Ana");
  await hideComments(page);
  const toggle = page.getByRole("button", { name: "Show comments" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Sort and filter" }).click();
  await page.getByRole("menuitemradio", { name: "Must fix" }).click();
  await expect(page.getByRole("button", { name: "Hide comments" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.getByTestId("comments-empty")).toContainText("No Must fix comments here");
});
