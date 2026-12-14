import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { CAPTURE_PARTIAL_NOTICE } from "../lib/capture/messages";
import { CLIENT_CAPTURE_TIMEOUT_MS } from "../lib/capture/use-capture";
import { LEGACY_V1 } from "../test/legacy-v1";
import { snapshotPng } from "./sample-snapshot";
import {
  createImageProject,
  createUrlProject,
  hideComments,
  mockCapture,
  mockFrameCheck,
  onlyCommentCard,
  openFolder,
  postComment,
  samplePng,
  seedFile,
  seedWorkspace,
  showComments,
} from "./squint-fixtures";

async function sandboxProject(page: Page, baseURL: string | undefined, name: string) {
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: `${baseURL}/sandbox`,
    status: 200,
  });
  await openFolder(page);
  await createUrlProject(page, `${baseURL}/sandbox`, name);
}

function snapshotImage(page: Page) {
  return page.getByRole("img", { name: /^Snapshot of/ });
}

/**
 * Where a pin points, in page px. Pins scale from their tip when selected or
 * hovered, so the tip doesn't move while that spring runs; the top edge does.
 */
async function pinTip(page: Page, name: string): Promise<number> {
  const box = await page.getByRole("button", { name, exact: true }).boundingBox();
  if (!box) throw new Error(`${name} isn't on screen`);
  return box.y + box.height;
}

test("a website comment pins to a snapshot, scrolls with it and keeps a screenshot", async ({
  page,
  baseURL,
}) => {
  // Slow enough that the snapshot started on creating the project is still on its way.
  const captures = await mockCapture(page, { delayMs: 2_000 });
  await sandboxProject(page, baseURL, "Snapshot review");
  await expect(page.getByTestId("preview-frame")).toBeVisible();

  await page.getByTestId("mode-comment").click();
  await expect(page.getByTestId("capture-progress")).toContainText("Taking a snapshot");
  await expect(snapshotImage(page)).toBeVisible();
  await expect(page.getByTestId("snapshot-bar")).toContainText("Snapshot");
  await expect(page.getByTestId("comment-overlay")).toBeFocused();

  await postComment(page, "Move the CTA up.", { x: 120, y: 90 }, "Ana");
  const pinName = "Comment 1 by Ana";
  await expect(page.getByRole("button", { name: pinName, exact: true })).toBeVisible();

  // The pin rides along with the snapshot as the canvas scrolls. On a phone the desktop
  // snapshot is scaled to fit, so the canvas may scroll less than asked.
  const area = page.getByTestId("canvas-area");
  const before = await pinTip(page, pinName);
  const scrolled = await area.evaluate((node) => {
    node.scrollBy({ top: 300, behavior: "instant" });
    return node.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(50);
  await expect.poll(async () => before - (await pinTip(page, pinName))).toBeCloseTo(scrolled, 0);
  await area.evaluate((node) => node.scrollTo({ top: 0, behavior: "instant" }));

  await showComments(page);
  const crop = onlyCommentCard(page).getByTestId("comment-crop");
  await expect(crop.locator("img")).toBeVisible();
  // The 3:2 thumbnail frames the part of the crop around the pin, so the crop overflows it.
  const thumb = await crop.boundingBox();
  const whole = await crop.getByTestId("comment-crop-frame").boundingBox();
  if (!thumb || !whole) throw new Error("The thumbnail isn't on screen");
  expect(thumb.width / thumb.height).toBeCloseTo(1.5, 1);
  expect(whole.width).toBeGreaterThan(thumb.width);
  await crop.click();
  const dialog = page.getByTestId("crop-dialog");
  await expect(dialog.getByRole("img", { name: "The area around pin 1" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Browse shows the live site; snapshot pins aren't drawn over it.
  await page.getByTestId("mode-browse").click();
  await expect(page.getByTestId("preview-frame")).toBeVisible();
  await expect(page.getByTestId("pin")).toHaveCount(0);

  // The snapshot and crop come back from the workspace, without a new capture.
  await page.reload();
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await expect(page.getByRole("button", { name: pinName, exact: true })).toBeVisible();
  await showComments(page);
  await expect(onlyCommentCard(page).getByTestId("comment-crop").locator("img")).toBeVisible();
  expect(captures()).toBe(1);
});

test("each breakpoint keeps its own snapshot and comments, and a pin opens its comment", async ({
  page,
  baseURL,
}) => {
  const captures = await mockCapture(page);
  const captureWidth = async (action: () => Promise<void>) => {
    const request = page.waitForRequest("**/api/capture");
    await action();
    return ((await request).postDataJSON() as { width: number }).width;
  };

  // Desktop is the default, captured at its fixed width whatever the window's size, as
  // soon as the project is created.
  expect(await captureWidth(() => sandboxProject(page, baseURL, "Breakpoint review"))).toBe(1440);
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await postComment(page, "Desktop hero.", { x: 120, y: 90 }, "Ana");
  const pin = page.getByRole("button", { name: "Comment 1 by Ana", exact: true });
  await expect(page.getByTestId("breakpoint-desktop")).toContainText("1");

  // The pin opens its comment beside it; Escape closes it and hands focus back to the pin.
  await pin.click();
  const popover = page.getByRole("dialog", { name: "Comment 1 by Ana" });
  await expect(popover).toContainText("Desktop hero.");
  await expect(pin).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(pin).toBeFocused();
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-mode", "comment");

  // Mobile gets its own capture, and none of Desktop's pins or comments.
  expect(await captureWidth(() => page.getByTestId("breakpoint-mobile").click())).toBe(390);
  await expect(snapshotImage(page)).toBeVisible();
  await expect(pin).toHaveCount(0);
  await showComments(page);
  await expect(page.getByTestId("comments-empty")).toBeVisible();
  await hideComments(page);

  // Browse frames the live site at the breakpoint's width.
  await page.getByTestId("mode-browse").click();
  await expect(page.getByTestId("canvas")).toHaveAttribute("data-frame-width", "390");

  // Back on Desktop, its snapshot and pin are still there, without another capture.
  await page.getByTestId("breakpoint-desktop").click();
  await page.getByTestId("mode-comment").click();
  await expect(pin).toBeVisible();
  expect(captures()).toBe(2);

  // The project's card shows the desktop snapshot instead of the favicon card.
  await openFolder(page);
  const card = page.getByTestId("project-card").filter({ hasText: "Breakpoint review" });
  await expect(card.locator('img[src^="blob:"]')).toBeVisible();
});

test("All breakpoints lists every breakpoint's comments, and a card switches to its breakpoint", async ({
  page,
  baseURL,
  isMobile,
}) => {
  await mockCapture(page);
  await sandboxProject(page, baseURL, "All breakpoints review");
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await postComment(page, "Desktop hero.", { x: 120, y: 90 }, "Ana");
  await page.getByTestId("breakpoint-mobile").click();
  await expect(snapshotImage(page)).toBeVisible();
  await postComment(page, "Mobile menu.", { x: 60, y: 60 });
  const desktopPin = page.getByRole("button", { name: "Comment 1 by Ana", exact: true });
  const mobilePin = page.getByRole("button", { name: "Comment 2 by Ana", exact: true });
  await expect(mobilePin).toBeVisible();

  // The list starts on the breakpoint shown; its cards don't name it.
  await showComments(page);
  const one = page.getByTestId("breakpoint-scope-one");
  await expect(one).toHaveAttribute("aria-checked", "true");
  await expect(one).toHaveText("Mobile");
  const cards = page.getByTestId("comment-card");
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId("comment-breakpoint")).toHaveCount(0);

  await page.getByTestId("breakpoint-scope-all").click();
  await expect(cards).toHaveCount(2);
  const desktopCard = cards.filter({ hasText: "Desktop hero." });
  const mobileCard = cards.filter({ hasText: "Mobile menu." });
  await expect(desktopCard.getByTestId("comment-breakpoint")).toHaveText("Desktop");
  await expect(mobileCard.getByTestId("comment-breakpoint")).toHaveText("Mobile");
  await expect(page.getByTestId("tab-active")).toContainText("2");
  // Only the stage's own breakpoint draws pins.
  await expect(desktopPin).toHaveCount(0);

  // Choosing Desktop's card brings Desktop's snapshot and its pin onto the stage.
  await desktopCard.getByRole("button", { name: /Comment 1 by Ana/ }).click();
  await expect(page.getByTestId("breakpoint-desktop")).toHaveAttribute("aria-checked", "true");
  await expect(desktopPin).toBeVisible();
  await expect(mobilePin).toHaveCount(0);
  if (isMobile) {
    // On a phone the sheet collapses to show the stage, and the pin takes the card's focus.
    await expect(page.getByRole("button", { name: "Show comments" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(desktopPin).toBeFocused();
    await showComments(page);
  } else {
    // Beside the stage, focus stays on the card that was chosen.
    await expect(desktopCard.getByRole("button", { name: /Comment 1 by Ana/ })).toBeFocused();
  }
  await expect(desktopCard.getByRole("button", { name: /Comment 1 by Ana/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The list keeps showing every breakpoint, and the other option names the new one.
  await expect(cards).toHaveCount(2);
  await expect(one).toHaveText("Desktop");

  // Nothing resolved anywhere: the empty state doesn't name a breakpoint.
  await page.getByTestId("tab-resolved").click();
  await expect(page.getByTestId("comments-empty")).toContainText("Nothing resolved yet");
  await page.getByTestId("tab-active").click();

  // The choice lasts for the visit only, like "All pages".
  await page.reload();
  await showComments(page);
  await expect(page.getByTestId("breakpoint-scope-one")).toHaveAttribute("aria-checked", "true");
  await expect(cards).toHaveCount(1);
});

test("refreshing the snapshot keeps earlier comments on their own snapshot", async ({
  page,
  baseURL,
  isMobile,
}) => {
  const captures = await mockCapture(page);
  await sandboxProject(page, baseURL, "Refresh review");
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await postComment(page, "Old hero.", { x: 140, y: 120 }, "Ana");
  const pin = page.getByRole("button", { name: "Comment 1 by Ana", exact: true });
  await expect(pin).toBeVisible();

  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect.poll(captures).toBe(2);
  await expect(pin).toHaveCount(0);
  await showComments(page);
  const card = onlyCommentCard(page);
  const chip = card.getByTestId("placement-chip");
  await expect(chip).toHaveAttribute("data-placement", "earlier");
  // The explanation is a tap away (no hover title), for touch too.
  await chip.click();
  await expect(chip).toHaveAttribute("aria-expanded", "true");
  await expect(card.getByTestId("placement-hint")).toBeVisible();

  await card.getByRole("button", { name: /Comment 1 by Ana/ }).click();
  const bar = page.getByTestId("snapshot-bar");
  await expect(bar).toContainText("Earlier snapshot");
  await expect(pin).toBeVisible();
  if (isMobile) {
    // The open sheet covered the stage, bar and all: it collapses, and the pin takes focus.
    await expect(page.getByRole("button", { name: "Show comments" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(pin).toBeFocused();
  }
  await bar.getByRole("button", { name: "Back to latest" }).click();
  await expect(bar).not.toContainText("Earlier snapshot");
  await expect(pin).toHaveCount(0);
});

test("a snapshot that only got the top of a long page says so, once", async ({ page, baseURL }) => {
  await mockCapture(page);
  await sandboxProject(page, baseURL, "Long page review");
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  const notice = page.getByTestId("capture-partial");
  await expect(notice).toHaveCount(0);

  const captures = await mockCapture(page, { partial: true });
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect.poll(captures).toBe(1);
  await expect(notice).toHaveText(CAPTURE_PARTIAL_NOTICE);
  await expect(page.getByTestId("snapshot-bar").getByRole("alert")).toHaveCount(0);

  // Only the capture that just finished says it: the snapshot doesn't keep it.
  await page.reload();
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("a failed snapshot offers Retry and a screenshot upload", async ({ page, baseURL }) => {
  await mockCapture(page, { failWith: "unreachable" });
  await sandboxProject(page, baseURL, "Flaky site");
  await page.getByTestId("mode-comment").click();
  const failed = page.getByTestId("capture-failed");
  await expect(failed).toContainText("We couldn't reach the site");

  await mockCapture(page);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(snapshotImage(page)).toBeVisible();
  await expect(failed).toHaveCount(0);

  // A site that refuses framing can still be captured; here the capture is refused too.
  await mockFrameCheck(page, {
    verdict: "blocked",
    reason: "csp",
    finalUrl: "https://internal.example/",
  });
  await mockCapture(page, { failWith: "private-host" });
  await openFolder(page);
  await createUrlProject(page, "internal.example", "Internal site");
  await page.getByTestId("mode-comment").click();
  await expect(failed).toContainText("public sites");
  await failed.getByTestId("screenshot-input").setInputFiles({
    name: "internal.png",
    mimeType: "image/png",
    buffer: await samplePng(page, "Internal"),
  });
  await expect(
    page.getByRole("img", { name: /Internal site, the image under review/ }),
  ).toBeVisible();
});

test("a snapshot that never comes back times out with Retry instead of loading forever", async ({
  page,
  baseURL,
}) => {
  await page.clock.install();
  await page.unroute("**/api/capture");
  // Never answers, like a server that died mid-capture.
  await page.route("**/api/capture", () => undefined);
  await sandboxProject(page, baseURL, "Silent site");
  await page.getByTestId("mode-comment").click();
  await expect(page.getByTestId("canvas-area")).toContainText("Taking a snapshot");

  await page.clock.runFor(CLIENT_CAPTURE_TIMEOUT_MS + 1_000);
  const failed = page.getByTestId("capture-failed");
  await expect(failed).toContainText("took too long");

  await mockCapture(page);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(snapshotImage(page)).toBeVisible();
});

test("an image comment gets a screenshot that survives delete and undo", async ({ page }) => {
  await openFolder(page);
  await createImageProject(page, "crop-check.png");
  await postComment(page, "Logo too small.", { x: 100, y: 80 }, "Leo");
  await showComments(page);
  const card = onlyCommentCard(page);
  await expect(card.getByTestId("comment-crop").locator("img")).toBeVisible();

  await card.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();
  await expect(card).toHaveCount(0);
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(card.getByTestId("comment-crop").locator("img")).toBeVisible();
});

test("undoing a delete doesn't reopen the comment's popover", async ({ page }) => {
  await openFolder(page);
  await createImageProject(page, "popover-undo.png");
  await postComment(page, "Button too close.", { x: 100, y: 80 }, "Leo");
  await hideComments(page);
  await page.getByRole("button", { name: "Comment 1 by Leo", exact: true }).click();
  const popover = page.getByTestId("pin-popover");
  await expect(popover).toBeVisible();

  // Space, since a click (or Enter on a pressable button) outside the popover closes it first.
  const showToggle = page.getByRole("button", { name: /Show comments/ });
  if (await showToggle.isVisible()) await showToggle.press("Space");
  await onlyCommentCard(page).getByRole("button", { name: "Delete comment 1" }).press("Space");
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .press("Space");
  await expect(popover).toHaveCount(0);
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).press("Space");
  await expect(onlyCommentCard(page)).toBeVisible();
  await expect(popover).not.toBeVisible();
});

test("website pins from before snapshots load from the workspace, labelled Live page", async ({
  page,
  baseURL,
}) => {
  const [folder] = LEGACY_V1.folders;
  const [site, mock] = LEGACY_V1.projects;
  const [onSite, onImage] = LEGACY_V1.comments;
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: `${baseURL}/sandbox`,
    status: 200,
  });
  await mockCapture(page);
  await seedWorkspace(
    page,
    {
      version: 3,
      folders: [{ ...folder, parentId: null }],
      projects: [
        { ...site, source: { kind: "url", url: `${baseURL}/sandbox` } },
        {
          ...mock,
          source: {
            kind: "pages",
            origin: "image",
            fileName: "checkout.png",
            pages: [{ id: "page-1", blobKey: "image:mock", name: "checkout.png" }],
          },
        },
      ],
      comments: [onSite, { ...onImage, pageId: "page-1" }],
      snapshots: [],
      replies: [],
      authorName: "Ana",
    },
    "/sandbox",
  );
  await seedFile(page, "mock", "image:mock", snapshotPng(600, 400));
  await page.goto("/p/site");

  await expect(page.getByTestId("preview-frame")).toBeVisible();
  const legacyPin = page.getByRole("button", { name: "Comment 1 by Ana", exact: true });
  await expect(legacyPin).toBeVisible();
  await showComments(page);
  const card = onlyCommentCard(page);
  await expect(card.getByTestId("placement-chip")).toHaveAttribute("data-placement", "frame");
  await expect(card.getByTestId("comment-crop")).toHaveCount(0);

  // The snapshot doesn't carry frame-anchored pins; selecting one goes back to the live frame.
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await expect(legacyPin).toHaveCount(0);
  await card.getByRole("button", { name: /Comment 1 by Ana/ }).click();
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-mode", "browse");
  await expect(legacyPin).toBeVisible();

  await page.goto("/p/mock");
  await showComments(page);
  await page.getByTestId("tab-resolved").click();
  await expect(
    page.getByRole("button", { name: "Comment 1 by Leo, resolved", exact: true }),
  ).toBeVisible();
});

test("undoing a delete keeps the earlier snapshot it was on, however long Undo waits", async ({
  page,
  baseURL,
}) => {
  await mockCapture(page);
  await sandboxProject(page, baseURL, "Undo keeper");
  await page.getByTestId("mode-comment").click();
  await expect(snapshotImage(page)).toBeVisible();
  await postComment(page, "On the first snapshot", { x: 140, y: 120 }, "Ana");
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect(page.getByRole("button", { name: "Comment 1 by Ana", exact: true })).toHaveCount(0);

  await showComments(page);
  const card = onlyCommentCard(page);
  await expect(card.getByTestId("placement-chip")).toHaveAttribute("data-placement", "earlier");
  await card.getByRole("button", { name: "Delete comment 1" }).click();
  await page
    .getByRole("dialog", { name: "Delete comment 1?" })
    .getByRole("button", { name: "Delete comment" })
    .click();

  // Hold the Undo toast open a while: the earlier snapshot must still be there after.
  const toast = page.getByTestId("toast").filter({ hasText: "Comment deleted" });
  await toast.hover();
  await page.waitForTimeout(1_500);
  await toast.getByRole("button", { name: "Undo" }).click();

  await expect(card.getByTestId("placement-chip")).toHaveAttribute("data-placement", "earlier");
  await card.getByRole("button", { name: /Comment 1 by Ana/ }).click();
  await expect(page.getByTestId("snapshot-bar")).toContainText("Earlier snapshot");
  await expect(snapshotImage(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Comment 1 by Ana", exact: true })).toBeVisible();
});
